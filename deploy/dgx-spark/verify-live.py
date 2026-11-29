"""Run from the Spark host against the loopback bindings of this Compose stack."""
import base64
import json
import secrets
import struct
import sys
import urllib.request
import zlib


def post(url, body):
    req = urllib.request.Request(url, json.dumps(body).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=180) as response:
        return json.load(response)


def completion(port, model, message, text=False):
    body = {"model": model, "messages": [{"role": "user", "content": message}],
            "temperature": 0, "max_tokens": 128, "response_format": {"type": "json_object"}}
    if text:
        body["chat_template_kwargs"] = {"enable_thinking": False}
    out = post("http://127.0.0.1:%d/v1/chat/completions" % port, body)
    if out.get("model") != model or out.get("provider") == "offline" or out.get("fallback"):
        raise ValueError("incorrect model identity or fallback at port %d" % port)
    choice = out["choices"][0]
    if choice.get("finish_reason") != "stop":
        raise ValueError("incomplete inference at port %d" % port)
    return json.loads(choice["message"]["content"])


def color_card(color):
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))
    rgb = {"red": b"\xff\0\0", "blue": b"\0\0\xff", "green": b"\0\xff\0"}[color]
    size = 96
    data = (b"\0" + rgb * size) * size
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
    return "data:image/png;base64," + base64.b64encode(png + chunk(b"IDAT", zlib.compress(data)) + chunk(b"IEND", b"")).decode()


def verify():
    app = "http://127.0.0.1:4580"
    config = json.load(urllib.request.urlopen(app + "/api/backend", timeout=10))
    if config.get("name") != "dgx" or config.get("active") is not True:
        raise ValueError("Workbench provider is not an active DGX backend")
    nonce = secrets.token_hex(5)
    answer = completion(30000, config["textModel"], 'Return JSON with the field nonce equal to "' + nonce + '".', True)
    if answer.get("nonce") != nonce:
        raise ValueError("text challenge failed")
    color = secrets.choice(["red", "green", "blue"])
    seen = completion(30001, config["visionModel"], [
        {"type":"text","text":"Inspect the supplied image and return JSON with its dominant color in the field color, using red, green or blue."},
        {"type":"image_url","image_url":{"url":color_card(color)}}])
    if seen.get("color") != color:
        raise ValueError("single-image blind color challenge failed")
    via_app = post(app + "/api/verify-live", {})
    if via_app.get("provider") != "dgx" or via_app.get("verified") is not True or any(
        via_app[k].get("provider") != "dgx" or via_app[k].get("fallback") is not False for k in ("text", "vision")
    ):
        raise ValueError("Workbench text or vision route fell back")
    print(json.dumps({"textModel":config["textModel"], "visionModel":config["visionModel"], "provider":"dgx",
                      "fallback":False, "color":color, "workbench":via_app}, ensure_ascii=False))
    print("LIVE_MODELS_VERIFIED")


if __name__ == "__main__":
    try:
        verify()
    except Exception as exc:
        sys.exit("LIVE_MODEL_CHECK_FAILED · " + str(exc))
