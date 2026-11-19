# Hermes skill tools

Source commit [f7e2898aaefc8f967dbf7345e3999a65672fe60e](https://github.com/NousResearch/hermes-agent/tree/f7e2898aaefc8f967dbf7345e3999a65672fe60e). The five upstream modules under `tools/` are unmodified upstream files. `finding_baseline.py` contains the upstream finding-key and introduced-findings functions. The JSON file holds public environment variable names from that revision's provider registry, without values. See LICENSE.

Miku calls only the local content scanner and text matcher through `bridge.py` using Python 3.11 or later and its standard library. The scanner compares before/after images in a temporary directory, mirroring the skill tree’s file sizes and modes for structural checks. Existing external links are omitted from both images. The app validates physical paths separately and writes by atomic replacement. Single-file Pi skills are scanned without exposing their parent directory. No Hermes agent, profile, server, or model is started.
