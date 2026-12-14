{
  "targets": [
    {
      "target_name": "desktop_host",
      "sources": [ "desktop_host.cc" ],
      "defines": [ "NAPI_VERSION=10", "UNICODE", "_UNICODE" ],
      "msvs_settings": {
        "VCCLCompilerTool": {
          "AdditionalOptions": [ "/std:c++17" ]
        }
      }
    }
  ]
}
