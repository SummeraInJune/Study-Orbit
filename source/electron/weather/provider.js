const WEATHER_ENDPOINT = "https://api.open-meteo.com/v1/forecast";
const REQUEST_TIMEOUT_MS = 12000;

const CONDITION_BY_CODE = new Map([
  [0, "晴"], [1, "少云"], [2, "多云"], [3, "阴"],
  [45, "雾"], [48, "雾凇"],
  [51, "小毛毛雨"], [53, "毛毛雨"], [55, "强毛毛雨"], [56, "冻毛毛雨"], [57, "强冻毛毛雨"],
  [61, "小雨"], [63, "中雨"], [65, "大雨"], [66, "冻雨"], [67, "强冻雨"],
  [71, "小雪"], [73, "中雪"], [75, "大雪"], [77, "米雪"],
  [80, "小阵雨"], [81, "阵雨"], [82, "强阵雨"], [85, "小阵雪"], [86, "强阵雪"],
  [95, "雷阵雨"], [96, "雷暴伴冰雹"], [99, "强雷暴伴冰雹"],
]);

function conditionForCode(code) {
  return CONDITION_BY_CODE.get(Number(code)) || "未知天气";
}

function finiteOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeOpenMeteoResponse(payload, fetchedAt = new Date().toISOString()) {
  const current = payload && typeof payload === "object" ? payload.current : null;
  if (!current || typeof current !== "object") throw new Error("天气服务返回格式无效");
  const weatherCode = finiteOrNull(current.weather_code);
  const temperature = finiteOrNull(current.temperature_2m);
  if (weatherCode === null && temperature === null) throw new Error("天气服务没有返回有效天气数据");
  const daily = payload.daily && typeof payload.daily === "object" ? payload.daily : {};
  const probabilities = Array.isArray(daily.precipitation_probability_max)
    ? daily.precipitation_probability_max
    : [];
  return {
    provider: "open-meteo",
    condition: conditionForCode(weatherCode),
    weatherCode: weatherCode === null ? null : Math.round(weatherCode),
    temperature: temperature === null ? null : Math.round(temperature * 10) / 10,
    apparentTemperature: finiteOrNull(current.apparent_temperature),
    precipitation: finiteOrNull(current.precipitation),
    precipitationProbability: finiteOrNull(probabilities[0]),
    isDay: current.is_day === 1 || current.is_day === true,
    timezone: typeof payload.timezone === "string" ? payload.timezone.slice(0, 80) : null,
    observedAt: fetchedAt,
    fetchedAt,
  };
}

class OpenMeteoProvider {
  constructor(options = {}) {
    this.fetchImpl = typeof options.fetchImpl === "function" ? options.fetchImpl : globalThis.fetch;
    this.endpoint = options.endpoint || WEATHER_ENDPOINT;
    this.timeoutMs = Math.max(1000, Number(options.timeoutMs) || REQUEST_TIMEOUT_MS);
  }

  async getCurrentByCoordinates({ latitude, longitude }, options = {}) {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw new Error("定位坐标无效");
    const key = `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
    if (this.inFlight && this.inFlight.key === key) return this.inFlight.promise;
    const url = new URL(this.endpoint);
    url.searchParams.set("latitude", String(latitude));
    url.searchParams.set("longitude", String(longitude));
    url.searchParams.set("current", "temperature_2m,apparent_temperature,is_day,precipitation,weather_code");
    url.searchParams.set("daily", "precipitation_probability_max");
    url.searchParams.set("forecast_days", "1");
    url.searchParams.set("timezone", "auto");
    const promise = this.request(url, options.signal);
    this.inFlight = { key, promise };
    try {
      return await promise;
    } finally {
      if (this.inFlight && this.inFlight.key === key) this.inFlight = null;
    }
  }

  async getCurrentByCity(city, options = {}) {
    if (!city || !Number.isFinite(city.latitude) || !Number.isFinite(city.longitude)) {
      throw new Error("城市天气参数无效");
    }
    return this.getCurrentByCoordinates(
      { latitude: city.latitude, longitude: city.longitude },
      options,
    );
  }

  async request(url, externalSignal) {
    if (typeof this.fetchImpl !== "function") throw new Error("当前运行环境不支持天气网络请求");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("timeout")), this.timeoutMs);
    const onAbort = () => controller.abort(externalSignal?.reason || new Error("aborted"));
    if (externalSignal) {
      if (externalSignal.aborted) onAbort();
      else externalSignal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      const response = await this.fetchImpl(url.toString(), {
        method: "GET",
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`天气服务返回 HTTP ${response.status}`);
      const payload = await response.json();
      return normalizeOpenMeteoResponse(payload);
    } catch (error) {
      if (controller.signal.aborted) {
        const aborted = new Error("天气请求超时或已取消");
        aborted.code = "timeout";
        throw aborted;
      }
      const mapped = new Error(error?.message || "天气请求失败");
      mapped.code = error?.code || "network";
      throw mapped;
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener("abort", onAbort);
    }
  }
}

module.exports = {
  OpenMeteoProvider,
  conditionForCode,
  normalizeOpenMeteoResponse,
  WEATHER_ENDPOINT,
};
