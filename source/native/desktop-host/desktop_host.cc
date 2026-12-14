#include <node_api.h>
#include <windows.h>
#include <cmath>
#include <cstring>
#include <string>

namespace {

HWND g_hwnd = nullptr;
HWND g_host = nullptr;
HWND g_original_parent = nullptr;
LONG_PTR g_original_style = 0;
LONG_PTR g_original_ex_style = 0;
RECT g_saved_rect = { 0, 0, 0, 0 };
bool g_attached = false;
bool g_style_changed = false;
DWORD g_attached_target_thread = 0;
DWORD g_attached_foreground_thread = 0;
HWND g_focus_proxy = nullptr;
HWND g_render_child = nullptr;
const wchar_t* kFocusProxyClass = L"XxtWidgetFocusProxy";
HWND EnsureFocusProxy();
void DestroyFocusProxy();
std::wstring g_host_class;
DWORD g_host_pid = 0;

std::wstring WindowClass(HWND hwnd) {
  wchar_t buffer[256] = { 0 };
  GetClassNameW(hwnd, buffer, 255);
  return std::wstring(buffer);
}

struct ClientFrame {
  RECT window;
  RECT client;
  POINT clientOrigin;
  int insetLeft;
  int insetTop;
  int insetWidth;
  int insetHeight;
};

bool ReadClientFrame(HWND hwnd, ClientFrame* out) {
  if (!hwnd || !IsWindow(hwnd) || !out) return false;
  if (!GetWindowRect(hwnd, &out->window)) return false;
  if (!GetClientRect(hwnd, &out->client)) return false;
  out->clientOrigin = { 0, 0 };
  if (!ClientToScreen(hwnd, &out->clientOrigin)) return false;
  out->insetLeft = out->clientOrigin.x - out->window.left;
  out->insetTop = out->clientOrigin.y - out->window.top;
  out->insetWidth = (out->window.right - out->window.left) - (out->client.right - out->client.left);
  out->insetHeight = (out->window.bottom - out->window.top) - (out->client.bottom - out->client.top);
  return true;
}

bool IsWorkerW(HWND hwnd) {
  return hwnd && WindowClass(hwnd) == L"WorkerW";
}

HWND FindNextWorkerW(HWND after) {
  HWND next = GetWindow(after, GW_HWNDNEXT);
  while (next) {
    if (IsWorkerW(next)) return next;
    next = GetWindow(next, GW_HWNDNEXT);
  }
  return nullptr;
}

HWND FindDesktopHost(HWND* out_host_class_source) {
  HWND progman = FindWindowW(L"Progman", nullptr);
  if (progman) {
    DWORD_PTR result = 0;
    SendMessageTimeoutW(progman, 0x052C, 0, 0, SMTO_NORMAL, 1000, &result);
    // The icon WorkerW is reparented to Progman by current Windows builds as
    // soon as WS_CHILD is applied, so use Progman directly and avoid the
    // intermediate parent (and its extra frame adjustment).
    if (out_host_class_source) *out_host_class_source = progman;
    return progman;
  }

  // Preferred: the WorkerW immediately after the WorkerW that contains the
  // desktop icon view. This layer is above the wallpaper and below icons.
  // Prefer the WorkerW that owns the desktop icon view. The child is placed
  // at the top of that host so desktop icons outside its rectangle stay usable.
  HWND worker = nullptr;
  EnumWindows([](HWND top, LPARAM param) -> BOOL {
    if (!IsWorkerW(top)) return TRUE;
    if (!FindWindowExW(top, nullptr, L"SHELLDLL_DefView", nullptr)) return TRUE;
    *reinterpret_cast<HWND*>(param) = top;
    return FALSE;
  }, reinterpret_cast<LPARAM>(&worker));
  if (worker) {
    if (out_host_class_source) *out_host_class_source = worker;
    return worker;
  }

  // Fallback: a WorkerW without the icon view (varies with shell versions).
  EnumWindows([](HWND top, LPARAM param) -> BOOL {
    if (!IsWorkerW(top)) return TRUE;
    if (FindWindowExW(top, nullptr, L"SHELLDLL_DefView", nullptr)) return TRUE;
    *reinterpret_cast<HWND*>(param) = top;
    return FALSE;
  }, reinterpret_cast<LPARAM>(&worker));
  if (worker) {
    if (out_host_class_source) *out_host_class_source = worker;
    return worker;
  }

  if (progman) {
    if (out_host_class_source) *out_host_class_source = progman;
    return progman;
  }
  return nullptr;
}

void SetString(napi_env env, napi_value object, const char* key, const std::wstring& value) {
  napi_value text;
  std::string utf8;
  if (!value.empty()) {
    int length = WideCharToMultiByte(CP_UTF8, 0, value.c_str(), (int)value.size(), nullptr, 0, nullptr, nullptr);
    if (length > 0) {
      utf8.resize((size_t)length);
      WideCharToMultiByte(CP_UTF8, 0, value.c_str(), (int)value.size(), utf8.data(), length, nullptr, nullptr);
    }
  }
  napi_create_string_utf8(env, utf8.c_str(), utf8.size(), &text);
  napi_set_named_property(env, object, key, text);
}

void SetBool(napi_env env, napi_value object, const char* key, bool value) {
  napi_value boolean;
  napi_get_boolean(env, value, &boolean);
  napi_set_named_property(env, object, key, boolean);
}

void SetInt(napi_env env, napi_value object, const char* key, int32_t value) {
  napi_value number;
  napi_create_int32(env, value, &number);
  napi_set_named_property(env, object, key, number);
}

void SetDouble(napi_env env, napi_value object, const char* key, double value) {
  napi_value number;
  napi_create_double(env, value, &number);
  napi_set_named_property(env, object, key, number);
}

napi_value MakeResult(napi_env env, bool ok, const char* code, const char* detail) {
  napi_value result;
  napi_create_object(env, &result);
  SetBool(env, result, "ok", ok);
  napi_value mode;
  napi_create_string_utf8(env, g_attached ? "attached" : "fallback", NAPI_AUTO_LENGTH, &mode);
  napi_set_named_property(env, result, "mode", mode);
  if (code) {
    napi_value value;
    napi_create_string_utf8(env, code, NAPI_AUTO_LENGTH, &value);
    napi_set_named_property(env, result, "code", value);
  }
  if (detail) {
    napi_value value;
    napi_create_string_utf8(env, detail, NAPI_AUTO_LENGTH, &value);
    napi_set_named_property(env, result, "detail", value);
  }
  return result;
}

bool ReadHwnd(napi_env env, napi_value value, HWND* out) {
  bool is_buffer = false;
  napi_is_buffer(env, value, &is_buffer);
  if (!is_buffer) {
    napi_throw_type_error(env, nullptr, "window handle must be a Buffer");
    return false;
  }
  void* data = nullptr;
  size_t length = 0;
  if (napi_get_buffer_info(env, value, &data, &length) != napi_ok || !data || length < sizeof(HWND)) {
    napi_throw_type_error(env, nullptr, "window handle Buffer is too small");
    return false;
  }
  std::memcpy(out, data, sizeof(HWND));
  if (!*out || !IsWindow(*out)) {
    napi_throw_error(env, nullptr, "window handle is not a valid HWND");
    return false;
  }
  return true;
}

napi_value Attach(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  HWND hwnd = nullptr;
  if (!ReadHwnd(env, args[0], &hwnd)) return nullptr;

  bool child_style = true;
  if (argc >= 2) {
    napi_valuetype type;
    napi_typeof(env, args[1], &type);
    if (type == napi_object) {
      napi_value styleValue;
      if (napi_get_named_property(env, args[1], "childStyle", &styleValue) == napi_ok) {
        napi_value coerced;
        bool value = true;
        if (napi_coerce_to_bool(env, styleValue, &coerced) == napi_ok &&
            napi_get_value_bool(env, coerced, &value) == napi_ok) {
          child_style = value;
        }
      }
    }
  }

  if (g_attached && g_hwnd == hwnd) {
    return MakeResult(env, true, nullptr, nullptr);
  }
  if (g_attached) {
    return MakeResult(env, false, "already-attached", "another window is already attached");
  }

  HWND classSource = nullptr;
  HWND host = FindDesktopHost(&classSource);
  if (!host) return MakeResult(env, false, "shell-not-found", "desktop host was not found");

  ClientFrame beforeFrame = { 0 };
  if (!ReadClientFrame(hwnd, &beforeFrame)) {
    return MakeResult(env, false, "bad-window", "could not read window bounds");
  }
  g_hwnd = hwnd;
  g_host = host;
  g_original_parent = GetParent(hwnd);
  g_original_style = GetWindowLongPtrW(hwnd, GWL_STYLE);
  g_original_ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
  g_saved_rect = beforeFrame.window;
  g_host_class = WindowClass(host);
  GetWindowThreadProcessId(host, &g_host_pid);
  g_style_changed = false;

  SetLastError(0);
  HWND previousParent = SetParent(hwnd, host);
  DWORD attachError = GetLastError();
  if (!previousParent && attachError != ERROR_SUCCESS) {
    HWND progman = FindWindowW(L"Progman", nullptr);
    if (progman && progman != host) {
      host = progman;
      classSource = progman;
      SetLastError(0);
      previousParent = SetParent(hwnd, host);
      attachError = GetLastError();
    }
  }
  if (!previousParent && attachError != ERROR_SUCCESS) {
    g_hwnd = nullptr;
    g_host = nullptr;
    std::string detail = "SetParent failed (error " + std::to_string((unsigned long)attachError) + ")";
    napi_value result = MakeResult(env, false, "attach-failed", detail.c_str());
    SetString(env, result, "hostClass", WindowClass(host));
    return result;
  }

  if (child_style) {
    LONG_PTR style = GetWindowLongPtrW(hwnd, GWL_STYLE);
    style &= ~(WS_POPUP | WS_THICKFRAME | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_BORDER | WS_DLGFRAME);
    style |= WS_CHILD | WS_CLIPSIBLINGS;
    SetWindowLongPtrW(hwnd, GWL_STYLE, style);
    LONG_PTR exStyle = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
    exStyle &= ~(WS_EX_APPWINDOW);
    SetWindowLongPtrW(hwnd, GWL_EXSTYLE, exStyle);
    g_style_changed = true;
  }

  POINT hostOrigin = { 0, 0 };
  ClientToScreen(host, &hostOrigin);
  ClientFrame afterFrame = { 0 };
  ReadClientFrame(hwnd, &afterFrame);
  int clientWidth = beforeFrame.client.right - beforeFrame.client.left;
  int clientHeight = beforeFrame.client.bottom - beforeFrame.client.top;
  int outerWidth = clientWidth + afterFrame.insetWidth;
  int outerHeight = clientHeight + afterFrame.insetHeight;
  int outerX = beforeFrame.clientOrigin.x - afterFrame.insetLeft;
  int outerY = beforeFrame.clientOrigin.y - afterFrame.insetTop;
  SetWindowPos(
    hwnd,
    HWND_TOP,
    outerX - hostOrigin.x,
    outerY - hostOrigin.y,
    outerWidth,
    outerHeight,
    SWP_NOACTIVATE | SWP_FRAMECHANGED
  );
  GetWindowRect(hwnd, &g_saved_rect);

  // Windows/Chromium may reparent the window while applying WS_CHILD (the
  // desktop icon WorkerW resolves to Progman on current builds). Track the
  // parent that actually took effect so the health check compares against
  // reality instead of the originally requested WorkerW.
  HWND actualParent = GetParent(hwnd);
  if (actualParent && IsWindow(actualParent)) {
    host = actualParent;
    classSource = actualParent;
    g_host = actualParent;
    g_host_class = WindowClass(actualParent);
    GetWindowThreadProcessId(actualParent, &g_host_pid);
  }
  g_attached = true;

  napi_value result = MakeResult(env, true, nullptr, nullptr);
  SetString(env, result, "hostClass", g_host_class);
  SetString(env, result, "parentAfterAttach", WindowClass(actualParent));
  SetBool(env, result, "hostAlive", g_host && IsWindow(g_host));
  SetInt(env, result, "hostProcessId", (int32_t)g_host_pid);
  SetBool(env, result, "childStyle", g_style_changed);
  return result;
}

napi_value Detach(napi_env env, napi_callback_info) {
  if (!g_attached || !g_hwnd || !IsWindow(g_hwnd)) {
    g_attached = false;
    g_hwnd = nullptr;
    g_host = nullptr;
    return MakeResult(env, true, nullptr, nullptr);
  }
  HWND hwnd = g_hwnd;
  HWND originalParent = g_original_parent;
  ClientFrame beforeFrame = { 0 };
  ReadClientFrame(hwnd, &beforeFrame);
  if (g_style_changed) {
    SetWindowLongPtrW(hwnd, GWL_STYLE, g_original_style);
    SetWindowLongPtrW(hwnd, GWL_EXSTYLE, g_original_ex_style);
  }
  SetParent(hwnd, originalParent);
  ClientFrame afterFrame = { 0 };
  ReadClientFrame(hwnd, &afterFrame);
  int clientWidth = beforeFrame.client.right - beforeFrame.client.left;
  int clientHeight = beforeFrame.client.bottom - beforeFrame.client.top;
  int outerWidth = clientWidth + afterFrame.insetWidth;
  int outerHeight = clientHeight + afterFrame.insetHeight;
  int outerX = beforeFrame.clientOrigin.x - afterFrame.insetLeft;
  int outerY = beforeFrame.clientOrigin.y - afterFrame.insetTop;
  POINT parentOrigin = { 0, 0 };
  if (originalParent) ClientToScreen(originalParent, &parentOrigin);
  SetWindowPos(
    hwnd,
    HWND_TOP,
    outerX - parentOrigin.x,
    outerY - parentOrigin.y,
    outerWidth,
    outerHeight,
    SWP_NOACTIVATE | SWP_FRAMECHANGED
  );
  if (GetWindowRect(hwnd, &g_saved_rect)) {
    // Keep the refreshed outer rectangle for the next attach.
  }
  if (g_attached_target_thread && g_attached_foreground_thread) {
    AttachThreadInput(g_attached_target_thread, g_attached_foreground_thread, FALSE);
    g_attached_target_thread = 0;
    g_attached_foreground_thread = 0;
  }
  DestroyFocusProxy();
  g_attached = false;
  g_style_changed = false;
  g_hwnd = nullptr;
  g_host = nullptr;
  g_original_parent = nullptr;
  return MakeResult(env, true, nullptr, nullptr);
}

LRESULT CALLBACK FocusProxyProc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam) {
  if (message == WM_KEYDOWN || message == WM_KEYUP || message == WM_CHAR ||
      message == WM_SYSKEYDOWN || message == WM_SYSKEYUP || message == WM_IME_CHAR) {
    if (g_render_child && IsWindow(g_render_child)) {
      return SendMessageW(g_render_child, message, wParam, lParam);
    }
    return 0;
  }
  return DefWindowProcW(hwnd, message, wParam, lParam);
}

HWND EnsureFocusProxy() {
  if (g_focus_proxy && IsWindow(g_focus_proxy)) return g_focus_proxy;
  HINSTANCE instance = GetModuleHandleW(nullptr);
  WNDCLASSEXW windowClass = { 0 };
  windowClass.cbSize = sizeof(windowClass);
  windowClass.lpfnWndProc = FocusProxyProc;
  windowClass.hInstance = instance;
  windowClass.lpszClassName = kFocusProxyClass;
  RegisterClassExW(&windowClass);
  g_focus_proxy = CreateWindowExW(
    WS_EX_TOOLWINDOW,
    kFocusProxyClass,
    L"",
    WS_POPUP,
    -32000,
    -32000,
    1,
    1,
    nullptr,
    nullptr,
    instance,
    nullptr
  );
  if (g_focus_proxy) ShowWindow(g_focus_proxy, SW_SHOWNOACTIVATE);
  return g_focus_proxy;
}

void DestroyFocusProxy() {
  g_render_child = nullptr;
  if (g_focus_proxy && IsWindow(g_focus_proxy)) DestroyWindow(g_focus_proxy);
  g_focus_proxy = nullptr;
}

HWND FindRenderChild(HWND parent) {
  HWND found = nullptr;
  EnumChildWindows(parent, [](HWND child, LPARAM param) -> BOOL {
    wchar_t className[128] = { 0 };
    GetClassNameW(child, className, 127);
    if (wcscmp(className, L"Chrome_RenderWidgetHostHWND") == 0) {
      *reinterpret_cast<HWND*>(param) = child;
      return FALSE;
    }
    return TRUE;
  }, reinterpret_cast<LPARAM>(&found));
  return found;
}

napi_value Focus(napi_env env, napi_callback_info) {
  if (!g_hwnd || !IsWindow(g_hwnd)) return MakeResult(env, false, "no-window", "window is not attached");
  if (g_attached_target_thread && g_attached_foreground_thread) {
    AttachThreadInput(g_attached_target_thread, g_attached_foreground_thread, FALSE);
    g_attached_target_thread = 0;
    g_attached_foreground_thread = 0;
  }
  HWND proxy = EnsureFocusProxy();
  bool foregroundOk = proxy && SetForegroundWindow(proxy) != 0;
  HWND foreground = foregroundOk ? proxy : GetForegroundWindow();
  DWORD foregroundThread = foreground ? GetWindowThreadProcessId(foreground, nullptr) : 0;
  DWORD targetThread = GetWindowThreadProcessId(g_hwnd, nullptr);
  if (foregroundThread && targetThread && foregroundThread != targetThread) {
    if (AttachThreadInput(targetThread, foregroundThread, TRUE)) {
      g_attached_target_thread = targetThread;
      g_attached_foreground_thread = foregroundThread;
    }
  }
  SetFocus(g_hwnd);
  HWND renderChild = FindRenderChild(g_hwnd);
  if (!renderChild) {
    RECT rect = { 0, 0, 0, 0 };
    if (GetWindowRect(g_hwnd, &rect)) {
      POINT center = { (rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2 };
      HWND hit = WindowFromPoint(center);
      if (hit) {
        wchar_t className[128] = { 0 };
        GetClassNameW(hit, className, 127);
        if (wcscmp(className, L"Chrome_RenderWidgetHostHWND") == 0) renderChild = hit;
      }
    }
  }
  g_render_child = renderChild;
  if (renderChild) SetFocus(renderChild);
  bool focused = GetFocus() == g_hwnd || (renderChild && GetFocus() == renderChild);
  if (!foregroundOk && !focused) {
    return MakeResult(env, false, "focus-failed", "SetFocus did not take effect");
  }
  return MakeResult(env, true, nullptr, nullptr);
}

napi_value State(napi_env env, napi_callback_info) {
  napi_value result;
  napi_create_object(env, &result);
  HWND parent = g_hwnd && IsWindow(g_hwnd) ? GetParent(g_hwnd) : nullptr;
  bool hostValid = g_attached && g_hwnd && g_host && IsWindow(g_hwnd) && IsWindow(g_host) && parent == g_host;
  SetBool(env, result, "attached", g_attached);
  SetBool(env, result, "hostValid", hostValid);
  SetString(env, result, "hostClass", g_host_class);
  SetString(env, result, "hostClassNow", WindowClass(g_host));
  SetString(env, result, "parentClass", WindowClass(parent));
  SetString(env, result, "windowClass", WindowClass(g_hwnd));
  SetBool(env, result, "hostAlive", g_host && IsWindow(g_host));
  RECT windowRect = { 0, 0, 0, 0 };
  RECT clientRect = { 0, 0, 0, 0 };
  if (g_hwnd && IsWindow(g_hwnd)) {
    GetWindowRect(g_hwnd, &windowRect);
    GetClientRect(g_hwnd, &clientRect);
  }
  SetInt(env, result, "rectWidth", windowRect.right - windowRect.left);
  SetInt(env, result, "rectHeight", windowRect.bottom - windowRect.top);
  SetInt(env, result, "clientWidth", clientRect.right - clientRect.left);
  SetInt(env, result, "clientHeight", clientRect.bottom - clientRect.top);
  if (g_hwnd && IsWindow(g_hwnd)) {
    SetDouble(env, result, "style", (double)(LONG_PTR)GetWindowLongPtrW(g_hwnd, GWL_STYLE));
    SetDouble(env, result, "exStyle", (double)(LONG_PTR)GetWindowLongPtrW(g_hwnd, GWL_EXSTYLE));
  }
  SetInt(env, result, "hostProcessId", (int32_t)g_host_pid);
  SetBool(env, result, "parentIsHost", parent == g_host);
  SetBool(env, result, "childStyle", g_style_changed);
  SetBool(env, result, "windowValid", g_hwnd && IsWindow(g_hwnd));
  return result;
}

napi_value GlobalBounds(napi_env env, napi_callback_info) {
  napi_value result;
  napi_create_object(env, &result);
  if (!g_hwnd || !IsWindow(g_hwnd)) {
    SetBool(env, result, "ok", false);
    return result;
  }
  ClientFrame frame = { 0 };
  if (!ReadClientFrame(g_hwnd, &frame)) {
    SetBool(env, result, "ok", false);
    return result;
  }
  int clientWidth = frame.client.right - frame.client.left;
  int clientHeight = frame.client.bottom - frame.client.top;
  // Contract v2: report the client area in screen physical pixels. The
  // JavaScript boundary performs the single DIP conversion, because a global
  // x/y cannot be divided by this window's scale on mixed-DPI desktops.
  SetBool(env, result, "ok", true);
  SetInt(env, result, "x", (int32_t)frame.clientOrigin.x);
  SetInt(env, result, "y", (int32_t)frame.clientOrigin.y);
  SetInt(env, result, "width", (int32_t)clientWidth);
  SetInt(env, result, "height", (int32_t)clientHeight);
  return result;
}

napi_value SetGlobalBounds(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value args[4];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 4) {
    napi_throw_type_error(env, nullptr, "setGlobalBounds requires x, y, width, height");
    return nullptr;
  }
  int32_t x = 0, y = 0, width = 0, height = 0;
  napi_get_value_int32(env, args[0], &x);
  napi_get_value_int32(env, args[1], &y);
  napi_get_value_int32(env, args[2], &width);
  napi_get_value_int32(env, args[3], &height);
  if (!g_hwnd || !IsWindow(g_hwnd)) return MakeResult(env, false, "no-window", "window is not attached");
  ClientFrame frame = { 0 };
  if (!ReadClientFrame(g_hwnd, &frame)) return MakeResult(env, false, "no-window", "window frame is unavailable");
  // Contract v2 input: target client rectangle in screen physical pixels.
  // No scale multiplication here; the caller already resolved the target DIP
  // rectangle against the destination display.
  int targetX = x - frame.insetLeft;
  int targetY = y - frame.insetTop;
  int outerWidth = width + frame.insetWidth;
  int outerHeight = height + frame.insetHeight;
  if (g_attached && g_host) {
    POINT hostOrigin = { 0, 0 };
    ClientToScreen(g_host, &hostOrigin);
    targetX -= hostOrigin.x;
    targetY -= hostOrigin.y;
  }
  SetWindowPos(
    g_hwnd,
    HWND_TOP,
    targetX,
    targetY,
    outerWidth,
    outerHeight,
    SWP_NOACTIVATE | SWP_FRAMECHANGED
  );
  return MakeResult(env, true, nullptr, nullptr);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
    { "attach", nullptr, Attach, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "detach", nullptr, Detach, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "focus", nullptr, Focus, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "state", nullptr, State, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "getClientScreenBounds", nullptr, GlobalBounds, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "setClientScreenBounds", nullptr, SetGlobalBounds, nullptr, nullptr, nullptr, napi_default, nullptr },
  };
  napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties);
  // Capability marker: an older module without this version must fall back to
  // a plain window instead of mixing DIP and physical units.
  napi_value api_version;
  napi_create_int32(env, 2, &api_version);
  napi_set_named_property(env, exports, "apiVersion", api_version);
  napi_value units;
  napi_create_string_utf8(env, "screen-physical-client", NAPI_AUTO_LENGTH, &units);
  napi_set_named_property(env, exports, "boundsUnits", units);
  return exports;
}

}  // namespace

NAPI_MODULE_INIT() {
  return Init(env, exports);
}
