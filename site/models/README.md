# Bundled human-move model

`maia3-5m-fp16-v1.onnx` is **Maia3-5M** (5.2M parameters) exported to ONNX with
FP16 weights and float32 inputs/outputs. Sharpfish uses it only as an optional
human-likelihood model during move grading in the Classic variant; Stockfish
remains the source of every objective evaluation.

- Upstream model and code: <https://github.com/CSSLab/maia3>,
  <https://huggingface.co/UofTCSSLab/Maia3-5M>
- ONNX export used here: <https://huggingface.co/bqrio/maia3-onnx>
  (`maia3-5m.fp16.onnx`, SHA-256
  `ca22fc3031975932e693f9758149302efc177749165443ed52de828add8864fa`)
- License: **GNU AGPL-3.0**, inherited from the upstream checkpoints; see
  `LICENSE-maia3.txt`. Sharpfish's complete source, including this file, is
  published at <https://github.com/plsgivemeachane/sharpfish>.

Citation: Daniel Monroe, George Eilender, Philip Chalmers, Zhenwei Tang and
Ashton Anderson, *Chessformer: A Unified Architecture for Chess Modeling*,
ICLR 2026, <https://openreview.net/forum?id=2ltBRzEHyd>.
