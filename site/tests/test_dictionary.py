import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
from dictionary import tex_to_html  # noqa: E402


def test_tex_keeps_the_text_and_drops_the_typesetting():
    source = "\\gen{f.}, \\pp{1} \\cl{a <Roma>}\n\\aut{Cic.} \\oeuv{Div.} \\refch{1, 23} L.~Porcius \\S{} 1 M'\\kern-0.2em.\n% note\n8~\\% {\\neufrm[}x{\\neufrm]}"
    assert tex_to_html(source) == ('<i>f.</i>, <br><span class="pp">1</span> <q>a &lt;Roma&gt;</q> <span class="aut">Cic.</span> '
                                   "<i>Div.</i> 1, 23 L.\u00a0Porcius § 1 M'. 8\u00a0% [x]").replace("\u00a0", " ")
