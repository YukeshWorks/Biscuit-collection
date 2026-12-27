"""Makes the phone's image-recognition files from TinyCLIP (MIT, https://github.com/wkcn/TinyCLIP).
   python make.py TinyCLIP-ViT-40M-32-Text-19M-LAION400M.pt OUT_DIR
Needs torch, open_clip_torch, onnx, onnxscript, onnxruntime. Writes vision.onnx (8-bit), words.bin, words.json."""
import json, os, sys
import numpy as np, torch, open_clip
from open_clip.model import CLIP, CLIPTextCfg, CLIPVisionCfg

HERE = os.path.dirname(os.path.abspath(__file__))
PROMPTS = ["a picture of {}.", "a drawing of {}.", "anime art of {}.", "an illustration with {} in it.", "a photo of {}."]

def load(path, quick_gelu=False):
    sd = {k.replace("module.", ""): v.float() for k, v in torch.load(path, map_location="cpu", weights_only=True)["state_dict"].items()}
    depth = lambda p: 1 + max(int(k[len(p):].split(".")[0]) for k in sd if k.startswith(p))
    m = CLIP(512, CLIPVisionCfg(layers=depth("visual.transformer.resblocks."), width=512, head_width=64, patch_size=32, image_size=224),
             CLIPTextCfg(context_length=77, vocab_size=49408, width=512, heads=8, layers=depth("transformer.resblocks.")), quick_gelu=quick_gelu)
    m.load_state_dict(sd)
    return m.eval()

def text(m, phrases, prompts=("{}",)):
    tok = open_clip.get_tokenizer("ViT-B-32")
    with torch.no_grad():
        e = sum(m.encode_text(tok([p.format(x) for x in phrases]), normalize=True) for p in prompts)
        return (e / e.norm(dim=-1, keepdim=True)).numpy()

def vocabulary(m):
    v = json.load(open(f"{HERE}/words.json"))
    things = [t.strip() for t in v["things"].split(",")]
    e = np.concatenate([text(m, things, PROMPTS), text(m, list(v["styles"].values())), text(m, list(v["places"].values()))])
    return {"things": things, "styles": list(v["styles"]), "places": list(v["places"])}, e.astype("<f4")

if __name__ == "__main__":
    src, out = sys.argv[1:3]
    os.makedirs(out, exist_ok=True)
    m = load(src)
    words, e = vocabulary(m)
    json.dump(words, open(f"{out}/words.json", "w"))
    e.tofile(f"{out}/words.bin")
    class Vision(torch.nn.Module):
        def __init__(self):
            super().__init__()
            self.m = m
        def forward(self, x): return self.m.encode_image(x, normalize=True)
    torch.onnx.export(Vision().requires_grad_(False), (torch.zeros(1, 3, 224, 224),), f"{out}/full.onnx", input_names=["image"], output_names=["embedding"], opset_version=17, dynamo=False)
    from onnxruntime.quantization import QuantType, quantize_dynamic
    quantize_dynamic(f"{out}/full.onnx", f"{out}/vision.onnx", weight_type=QuantType.QUInt8, per_channel=False, op_types_to_quantize=["MatMul", "Gemm"])
