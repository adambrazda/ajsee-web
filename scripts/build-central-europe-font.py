"""Build the common Central European Inter subset; preserve all upstream fonts."""
import json
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont

directory = Path("dist/fonts")
source = directory / "inter-latin-ext-wght-normal.woff2"
target = directory / "inter-central-europe-wght-normal.woff2"
required = {ord(c) for c in "ĄąĆćČčĎďĘęĚěĹĺĽľŁłŃńŇňŐőŔŕŘřŚśŠšŤťŮůŰűŹźŻżŽž"}
with TTFont(source, recalcTimestamp=False) as original:
    cmap = original.getBestCmap()
    core = sorted(cp for cp in cmap if 0x100 <= cp <= 0x17F)
    if not required <= set(core):
        raise ValueError("Inter upstream is missing required Central European glyphs")
    metrics = {cp: original["hmtx"].metrics[cmap[cp]] for cp in core}
    axes = [(a.axisTag, a.minValue, a.defaultValue, a.maxValue) for a in original["fvar"].axes]
    units = original["head"].unitsPerEm
    vertical = tuple(getattr(original["hhea"], k) for k in ("ascent", "descent", "lineGap"))

with TTFont(source, recalcTimestamp=False) as font:
    options = subset.Options()
    options.layout_features = ["*"]
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    options.name_legacy = True
    options.recalc_timestamp = False
    options.hinting = True
    sub = subset.Subsetter(options=options)
    # Retain combining marks from the source for layout/mark positioning.
    # Only the actual central-European cmap is advertised as the new CSS face.
    marks = [cp for cp in cmap if 0x300 <= cp <= 0x36F]
    sub.populate(unicodes=core + marks)
    sub.subset(font)
    font.flavor = "woff2"
    font.save(target)

with TTFont(target) as font:
    newmap = font.getBestCmap()
    assert set(core) <= set(newmap), "missing subset glyph"
    assert all(font["hmtx"].metrics[newmap[cp]] == metrics[cp] for cp in core), "changed advance or side bearing"
    assert [(a.axisTag, a.minValue, a.defaultValue, a.maxValue) for a in font["fvar"].axes] == axes, "changed variation axes"
    assert font["head"].unitsPerEm == units, "changed scale"
    assert tuple(getattr(font["hhea"], k) for k in ("ascent", "descent", "lineGap")) == vertical, "changed vertical metrics"

before, after = source.stat().st_size, target.stat().st_size
if not 0 < after < before:
    raise ValueError("Central European font did not become smaller")
manifest = {"original": source.name, "subset": target.name, "codepoints": core,
            "originalBytes": before, "subsetBytes": after}
(directory / "ajsee-central-europe.json").write_text(json.dumps(manifest, sort_keys=True) + "\n", encoding="utf-8")
print(f"[font subset] Inter central Europe: {before} -> {after} bytes; {len(core)} advertised glyphs; full upstream retained")
