# -*- coding: utf-8 -*-
"""Etapa 4: renumeração de tabelas, índices de figuras/tabelas e gravação final."""
import os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import docx_helpers as H
from docx import Document
from docx.text.paragraph import Paragraph
from docx.table import Table

W_ = H.W
doc = Document('/tmp/stage3.docx')

def P(prefix):
    for p in doc.paragraphs:
        t = p.text.strip()
        if t.startswith(prefix) and len(t) > len(prefix) + 2 and p._p.find('.//' + W_ + 'drawing') is None:
            return p
    for p in doc.paragraphs:
        if p.text.strip().startswith(prefix):
            return p
    raise KeyError(prefix)

def heading_like(template, text):
    p = H.new_paragraph(template, template_par=template)
    sr = H.style_rpr(doc, template)
    r = p.add_run()
    if sr is not None:
        r._r.insert(0, sr)
    r.bold = True
    r.text = text
    return p

# (a renumeração já é feita na etapa 3)

# ---------------------------------------------------- 2) índice de figuras
BODY = P('A fundamentação teórica permitiu identificar')
idx_anchor = P('13. REFERÊNCIAS BIBLIOGRÁFICAS')
h = heading_like(idx_anchor, 'ÍNDICE DE FIGURAS E TABELAS')
cur = h
figs = [(p.text.split('–')[0].strip(), p.text.split('–', 1)[1].strip())
        for p in doc.paragraphs
        if re.match(r'Figura \d+ –', p.text.strip())]
for num, cap in figs:
    cur = H.add_plain(doc, cur, f'{num} – {cap}', BODY)
tabs = [(p.text.split('–')[0].strip(), p.text.split('–', 1)[1].strip())
        for p in doc.paragraphs
        if re.match(r'Tabela \d+ –', p.text.strip())]

for num, cap in tabs:
    cur = H.add_plain(doc, cur, f'{num} – {cap}', BODY)
print('indice criado:', len(figs), 'figuras,', len(tabs), 'tabelas')

# ---------------------------------------------------- 3) apêndice A com título
p_ap = P('Apêndice A')
H.set_text(doc, p_ap, 'Apêndice A – Esquema eléctrico de potência e de comando e lógica Ladder do CLP, simulados em CADe_SIMU e PC_SIMU.')
p_ap.alignment = 2  # JUSTIFY
print('apendice ok')

# ---------------------------------------------------- 3b) remover ligações externas órfãs
from docx.opc.constants import RELATIONSHIP_TYPE as RT
removed = 0
for rid, rel in list(doc.part.rels.items()):
    if rel.is_external and rel.reltype.endswith('/image'):
        try:
            doc.part.rels.pop(rid)
            removed += 1
        except Exception:
            pass
# e garantir que nenhuma imagem remota ficou no corpo nem nos cabeçalhos
app_props = doc.core_properties
app_props.comments = ''

# ---------------------------------------------------- 3c) imagens flutuantes -> em linha
from docx.oxml import OxmlElement
WP = H.WP
def anchor_to_inline(child):
    for anch in list(child.iter(WP + 'anchor')):
        inl = OxmlElement('wp:inline')
        for attr in ('distT', 'distB', 'distL', 'distR'):
            if anch.get(attr) is not None:
                inl.set(attr, anch.get(attr))
        for tag in ('extent', 'effectExtent', 'docPr', 'cNvGraphicFramePr', 'graphic'):
            el = anch.find(WP + tag)
            if el is not None:
                inl.append(el)
        anch.getparent().replace(anch, inl)
converted = 0
body = doc.element.body
for i, child in enumerate(body):
    if child.tag == H.W + 'p' and i > 6:   # mantém os dois logótipos da capa
        n = len(list(child.iter(WP + 'anchor')))
        if n:
            anchor_to_inline(child)
            converted += n
print('imagens flutuantes convertidas:', converted)

# ---------------------------------------------------- 4) verificação de integridade
import zipfile
doc.save('/tmp/final.docx')
z = zipfile.ZipFile('/tmp/final.docx')
media = [n for n in z.namelist() if n.startswith('word/media/')]
print('imagens embutidas:', len(media))
xml = z.read('word/document.xml').decode('utf8')
print('ligações externas restantes (r:link):', xml.count('r:link='))
print('relações externas:', z.read('word/_rels/document.xml.rels').decode().count('TargetMode="External"'))
