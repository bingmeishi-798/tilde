# Offline wake word model

Source: `sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20` from the
`kws-models` release of `k2-fsa/sherpa-onnx`:

https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20.tar.bz2

License: Apache License, Version 2.0 (Apache-2.0), same as the upstream
`sherpa-onnx` repository.

The release's `checksum.txt` gives the archive's SHA-256 as
`68447f4fbc67e70eee3a93961f36e81e98f47aef73ce7e7ca00885c6cd3616a6`.

This folder keeps the quantized chunk-16 encoder and joiner, the chunk-16
decoder and `tokens.txt`. The desktop pet's keyword spotter reads them. The
wake word `小猪小猪` is spelled `x iǎo zh ū x iǎo zh ū` in the model's pinyin
tokens.
