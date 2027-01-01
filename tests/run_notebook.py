"""Runs the code of a notebook without Jupyter and without drawing its charts.

Usage: python3 run_notebook.py file.ipynb < expressions.json
Prints the text written by each cell and the values of the expressions, calculated at the end.
"""
import contextlib
import io
import json
import sys
from unittest import mock

sys.modules["matplotlib"] = mock.MagicMock()
sys.modules["matplotlib.pyplot"] = sys.modules["matplotlib"].pyplot

with open(sys.argv[1], encoding="utf-8") as file:
    cells = [cell for cell in json.load(file)["cells"] if cell["cell_type"] == "code"]
names, printed = {}, []
for cell in cells:
    text = io.StringIO()
    with contextlib.redirect_stdout(text):
        exec("".join(cell["source"]), names)
    printed.append(text.getvalue())
print(json.dumps({"printed": printed, "values": [eval(x, names) for x in json.load(sys.stdin)]}))
