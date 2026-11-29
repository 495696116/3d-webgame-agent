"""Run from the Spark host against the loopback bindings of this Compose stack."""
import json
import secrets
import sys
import urllib.request
from pathlib import Path


def post(url, body):
    req = urllib.request.Request(url, json.dumps(body).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=180) as response:
        return json.load(response)


def completion(port, model, message, text=False):
    body = {
        "model": model,
        "messages": [{"role": "user", "content": message}],
        "temperature": 0,
        "max_tokens": 128 if text else 1200,
        "response_format": {"type": "json_object"},
    }
    if text:
        body["chat_template_kwargs"] = {"enable_thinking": False}
    out = post("http://127.0.0.1:%d/v1/chat/completions" % port, body)
    if out.get("model") != model or out.get("provider") == "offline" or out.get("fallback", False) is not False:
        raise ValueError("incorrect model identity or fallback at port %d" % port)
    choice = out["choices"][0]
    if choice.get("finish_reason") != "stop":
        raise ValueError("incomplete inference at port %d" % port)
    return json.loads(choice["message"]["content"])


def check_findings(response, expected):
    found = response.get("findings")
    if not isinstance(found, list) or len(found) != len(expected) or len({camera for camera, _ in expected}) < 2:
        raise ValueError("missing multi-camera findings")
    for item in found:
        if not isinstance(item, dict) or type(item.get("cameraId")) is not int:
            raise ValueError("invalid camera ID")
    actual = {(item["cameraId"], item.get("code")) for item in found}
    if actual != expected:
        raise ValueError("six-camera diagnosis disagrees with the challenge")


def verify(app="http://127.0.0.1:4580", text_port=30000, vision_port=30001):
    with urllib.request.urlopen(app + "/api/backend", timeout=10) as response:
        config = json.load(response)
    if config.get("name") != "dgx" or config.get("active") is not True:
        raise ValueError("Workbench provider is not an active DGX backend")
    nonce = secrets.token_hex(5)
    question = f'Return JSON with the field nonce equal to "{nonce}".'
    answer = completion(text_port, config["textModel"], question, text=True)
    if answer.get("nonce") != nonce:
        raise ValueError("text challenge failed")
    frames = json.loads(Path(__file__).with_name("visual-challenge.json").read_text())["frames"]
    if len(frames) != 6 or len({f["image"] for f in frames}) != 6:
        raise ValueError("six distinct camera PNGs required")
    secrets.SystemRandom().shuffle(frames)
    expected = {(i, f["code"]) for i, f in enumerate(frames) if f["code"]}
    prompt = (
        "Blindly inspect the six game camera images in order, starting at cameraId 0. "
        "Return JSON with findings listing cameraId and code for each visibly defective camera. "
        "Use HIGHLIGHT_CLIP for washed-out highlights and LOW_EXPOSURE for severe darkness. Omit healthy cameras."
    )
    payload = [{"type": "text", "text": prompt}]
    payload.extend({"type": "image_url", "image_url": {"url": f["image"]}} for f in frames)
    seen = completion(vision_port, config["visionModel"], payload)
    check_findings(seen, expected)
    via_app = post(app + "/api/verify-live", {})
    if via_app.get("provider") != "dgx" or via_app.get("verified") is not True or any(
        via_app[k].get("provider") != "dgx" or via_app[k].get("fallback") is not False for k in ("text", "vision")
    ):
        raise ValueError("Workbench text or vision route fell back")
    vision = via_app["vision"]
    if (
        via_app["text"].get("model") != config["textModel"]
        or vision.get("model") != config["visionModel"]
        or vision.get("cameraCount") != 6
    ):
        raise ValueError("Workbench reported wrong model identity or camera count")
    check_findings(vision, {(f["cameraId"], f["code"]) for f in vision["expected"]})
    record = {
        "textModel": config["textModel"],
        "visionModel": config["visionModel"],
        "provider": "dgx",
        "fallback": False,
        "cameraCount": 6,
        "findings": seen["findings"],
        "workbench": via_app,
    }
    print(json.dumps(record, ensure_ascii=False))
    print("LIVE_MODELS_VERIFIED")


if __name__ == "__main__":
    try:
        verify()
    except Exception as exc:
        sys.exit("LIVE_MODEL_CHECK_FAILED · " + str(exc))
