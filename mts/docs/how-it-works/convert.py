"""HOW-IT-WORKS.md -> body.html, in the layout of the Observator manuals.

Handles what the guide uses: ## and ### headings, paragraphs, - bullets, 1. steps,
pipe tables, **bold**, *italic* and !file.svg.
"""
import html
import re
import sys

here = sys.argv[1]
lines = open(f'{here}/HOW-IT-WORKS.md', encoding='utf-8').read().splitlines()


def inline(t: str) -> str:
    t = html.escape(t, quote=False)
    t = re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', t)
    return re.sub(r'\*(.+?)\*', r'<i>\1</i>', t)


def cells(row: str) -> list[str]:
    return [c.strip() for c in row.strip()[1:-1].split('|')]


def take(i: int, pattern: str) -> tuple[list[str], int]:
    """The run of lines from i that match, and where it ends."""
    start = i
    while i < len(lines) and re.match(pattern, lines[i]):
        i += 1
    return lines[start:i], i


out, i = [], 0
while i < len(lines):
    line = lines[i]
    if line.startswith('|'):
        rows, i = take(i, r'\|')
        head = ''.join(f'<th>{inline(c)}</th>' for c in cells(rows[0]))
        body = ''.join('<tr>' + ''.join(f'<td>{inline(c)}</td>' for c in cells(r)) + '</tr>' for r in rows[2:])
        out.append(f'<table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>')
        continue
    if line.startswith('- ') or re.match(r'\d+\. ', line):
        tag, pattern = ('ul', r'- ') if line.startswith('- ') else ('ol', r'\d+\. ')
        items, i = take(i, pattern)
        out.append(f'<{tag}>' + ''.join(f'<li>{inline(re.sub(pattern, "", x, count=1))}</li>' for x in items) + f'</{tag}>')
        continue
    if line.startswith('### '):
        out.append(f'<h3>{inline(line[4:])}</h3>')
    elif line.startswith('## '):
        out.append(f'<h2>{inline(line[3:])}</h2>')
    elif line.startswith('!'):
        out.append('<figure>' + open(f'{here}/{line[1:]}', encoding='utf-8').read() + '</figure>')
    elif line.strip():
        out.append(f'<p>{inline(line)}</p>')
    i += 1

template = open(f'{here}/body.template.html', encoding='utf-8').read()
open(f'{here}/body.html', 'w', encoding='utf-8').write(template.replace('<!--BODY-->', '\n'.join(out)))
