# -*- coding: utf-8 -*-
"""
Reestrutura 'projecto/Reginaldo projecto.docx' seguindo o modelo academico do
documento 'New projecto Davinio (1).docx' (estrutura e normas apenas; conteudo
tecnico mantido).

Entrada : /tmp/base_projecto.docx  (copia intacta do relatorio entregue)
Saida   : projecto/Reginaldo projecto.docx
"""
import copy
import os
import re
import sys
import unicodedata
from xml.sax.saxutils import escape

from docx import Document
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.opc.packuri import PackURI
from docx.opc.part import Part
from docx.oxml import parse_xml
from docx.oxml.ns import qn
from docx.shared import Pt, RGBColor
from lxml import etree

BASE = '/tmp/base_projecto.docx'
OUT = 'projecto/Reginaldo projecto.docx'
MEDIA = 'projecto/imagens'

W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
NS = 'xmlns:w="%s" xmlns:r="%s"' % (W, R)
TNR = 'Times New Roman'

doc = Document(BASE)
body = doc.element.body
ORIG = [copy.deepcopy(el) for el in body if el.tag != '{%s}sectPr' % W]
SECTPR = copy.deepcopy(body[-1])

# ---------------------------------------------------------------- utilitarios


def q(tag):
    return '{%s}%s' % (W, tag)


def text_of(el):
    if el.tag != q('p'):
        return ''
    return ''.join(t.text or '' for t in el.iter(q('t')))


def norm(s):
    s = unicodedata.normalize('NFKD', s)
    s = ''.join(c for c in s if not unicodedata.combining(c))
    return ' '.join(s.lower().split())


def index_of(needle, occurrence=0):
    """indice (na lista ORIG) do paragrafo cujo texto normalizado == needle"""
    hits = [i for i, el in enumerate(ORIG) if norm(text_of(el)) == norm(needle)]
    if not hits:
        raise SystemExit('paragrafo nao encontrado: %r' % needle)
    return hits[occurrence]


def index_starts(prefix, occurrence=0):
    hits = [i for i, el in enumerate(ORIG) if norm(text_of(el)).startswith(norm(prefix))]
    if not hits:
        raise SystemExit('prefixo nao encontrado: %r' % prefix)
    return hits[occurrence]


def runs_xml(text, bold=False, italic=False, size=24, color='000000', underline=False):
    out = []
    parts = text.split('**')
    for i, part in enumerate(parts):
        if not part:
            continue
        b = bold or (i % 2 == 1)
        rpr = ['<w:rFonts w:ascii="%s" w:hAnsi="%s" w:cs="%s" w:eastAsia="%s"/>' % ((TNR,) * 4)]
        if b:
            rpr.append('<w:b/><w:bCs/>')
        if italic:
            rpr.append('<w:i/><w:iCs/>')
        if underline:
            rpr.append('<w:u w:val="single"/>')
        rpr.append('<w:color w:val="%s"/>' % color)
        rpr.append('<w:sz w:val="%d"/><w:szCs w:val="%d"/>' % (size, size))
        out.append('<w:r><w:rPr>%s</w:rPr><w:t xml:space="preserve">%s</w:t></w:r>'
                   % (''.join(rpr), escape(part)))
    return ''.join(out)


STYLE_ID = {'Heading 1': 'Ttulo1', 'Heading 2': 'Ttulo2', 'Heading 3': 'Ttulo3',
            'List Bullet': 'Listacommarcas', 'LegendaFigura': 'LegendaFigura',
            'LegendaTabela': 'LegendaTabela', 'FonteLegenda': 'FonteLegenda'}


def sid(name):
    return STYLE_ID.get(name, name)


def P(text, style=None, jc='both', before=None, after=120, line=360,
      keepnext=False, pagebreak=False, indent=None, size=24, bold=False,
      italic=False, numbering=None, keep=False):
    ppr = []
    if style:
        ppr.append('<w:pStyle w:val="%s"/>' % sid(style))
    if pagebreak:
        ppr.append('<w:pageBreakBefore/>')
    if keepnext or keep:
        ppr.append('<w:keepNext/>')
    if numbering:
        ppr.append('<w:numPr><w:ilvl w:val="0"/><w:numId w:val="%d"/></w:numPr>' % numbering)
    sp = '<w:spacing'
    if before is not None:
        sp += ' w:before="%d" w:beforeAutospacing="0"' % before
    if after is not None:
        sp += ' w:after="%d" w:afterAutospacing="0"' % after
    sp += ' w:line="%d" w:lineRule="auto"/>' % line
    ppr.append(sp)
    if indent:
        ppr.append('<w:ind w:left="%d" w:firstLine="%d"/>' % (indent, indent))
    ppr.append('<w:jc w:val="%s"/>' % jc)
    ppr.append('<w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s" w:cs="%s" w:eastAsia="%s"/>'
               '<w:color w:val="000000"/><w:sz w:val="%d"/><w:szCs w:val="%d"/></w:rPr>'
               % ((TNR,) * 4 + (size, size)))
    xml = '<w:p %s><w:pPr>%s</w:pPr>%s</w:p>' % (NS, ''.join(ppr),
                                                 runs_xml(text, bold, italic, size))
    return parse_xml(xml)


def link_p(text, url):
    ppr = ('<w:pPr><w:spacing w:before="0" w:after="120" w:line="360" w:lineRule="auto"/>'
           '<w:ind w:left="0" w:firstLine="0"/><w:jc w:val="left"/>'
           '<w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s"/><w:sz w:val="22"/></w:rPr></w:pPr>'
           % ((TNR,) * 2))
    rid = doc.part.relate_to(url, RT.HYPERLINK, is_external=True)
    xml = ('<w:p %s>%s<w:hyperlink r:id="%s"><w:r><w:rPr>'
           '<w:rFonts w:ascii="%s" w:hAnsi="%s"/><w:color w:val="0563C1"/>'
           '<w:u w:val="single"/><w:sz w:val="22"/></w:rPr>'
           '<w:t xml:space="preserve">%s</w:t></w:r></w:hyperlink></w:p>'
           % (NS, ppr, rid, TNR, TNR, escape(text)))
    return parse_xml(xml)


def field_p(instr, placeholder):
    ppr = ('<w:pPr><w:spacing w:before="0" w:after="120" w:line="360" w:lineRule="auto"/>'
           '<w:jc w:val="left"/><w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s"/>'
           '<w:sz w:val="24"/></w:rPr></w:pPr>' % ((TNR,) * 2))
    xml = ('<w:p %s>%s'
           '<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r>'
           '<w:r><w:instrText xml:space="preserve">%s</w:instrText></w:r>'
           '<w:r><w:fldChar w:fldCharType="separate"/></w:r>'
           '<w:r><w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s"/><w:i/><w:color w:val="808080"/>'
           '<w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">%s</w:t></w:r>'
           '<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>'
           % (NS, ppr, escape(instr), TNR, TNR, escape(placeholder)))
    return parse_xml(xml)


def pagebreak():
    return parse_xml('<w:p %s><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/>'
                     '</w:pPr><w:r><w:br w:type="page"/></w:r></w:p>' % NS)


def blank(after=120):
    return P('', after=after)


# ------------------------------------------------------------ normalizacao


def _strip_rstyle(rpr):
    for tag in ('rStyle',):
        for e in rpr.findall(q(tag)):
            rpr.remove(e)


def normalize_p(el, jc='both', after=120, before=None, line=360, center_if_image=True):
    """uniformiza um paragrafo clonado: Times New Roman 12, justificado, 1,5"""
    ppr = el.find(q('pPr'))
    if ppr is None:
        ppr = parse_xml('<w:pPr %s/>' % NS)
        el.insert(0, ppr)
    has_img = bool(list(el.iter('{%s}drawing' % W)))
    has_num = ppr.find(q('numPr')) is not None
    style = ppr.find(q('pStyle'))
    style_val = style.get(q('val')) if style is not None else None

    # limpar pPr
    for tag in ('spacing', 'ind', 'jc', 'contextualSpacing', 'tabs', 'rPr', 'pageBreakBefore'):
        for e in ppr.findall(q(tag)):
            ppr.remove(e)
    if style is not None and style_val not in ('Listacommarcas', 'List Paragraph'):
        ppr.remove(style)

    new = []
    if style is not None and style_val == 'Listacommarcas':
        ppr.remove(style)
        ppr.insert(0, parse_xml('<w:pStyle %s w:val="Listacommarcas"/>' % NS))

    if has_img:
        new.append('<w:keepNext/>')
    new.append('<w:spacing%s w:after="%d" w:afterAutospacing="0" w:line="%d" w:lineRule="auto"/>'
               % ((' w:before="%d"' % before) if before is not None else '', after, line))
    if has_num:
        new.append('<w:ind w:left="720" w:firstLine="0"/>')
    new.append('<w:jc w:val="%s"/>' % ('center' if has_img and center_if_image else jc))
    new.append('<w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s" w:cs="%s" w:eastAsia="%s"/>'
               '<w:color w:val="000000"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>'
               % ((TNR,) * 4))
    for frag in new:
        ppr.append(parse_xml('<root %s>%s</root>' % (NS, frag))[0])

    # runs
    for run in el.findall(q('r')):
        rpr = run.find(q('rPr'))
        if rpr is None:
            rpr = parse_xml('<w:rPr %s/>' % NS)
            run.insert(0, rpr)
        strong = False
        for e in list(rpr):
            tag = etree.QName(e).localname
            if tag == 'rStyle':
                strong = e.get(q('val')) in ('Forte', 'Strong', 'IntenseEmphasis')
                rpr.remove(e)
            elif tag in ('rFonts', 'sz', 'szCs', 'color', 'kern', 'noProof', 'lang',
                         'w', 'spacing', 'position'):
                if tag != 'noProof':
                    rpr.remove(e)
                else:
                    rpr.remove(e)
        if strong and rpr.find(q('b')) is None:
            rpr.append(parse_xml('<w:b %s/>' % NS))
        head = parse_xml('<w:rFonts %s w:ascii="%s" w:hAnsi="%s" w:cs="%s" w:eastAsia="%s"/>'
                         % (NS, TNR, TNR, TNR, TNR))
        rpr.insert(0, head)
        rpr.append(parse_xml('<w:color %s w:val="000000"/>' % NS))
        rpr.append(parse_xml('<w:sz %s w:val="24"/>' % NS))
        rpr.append(parse_xml('<w:szCs %s w:val="24"/>' % NS))
    # remover marcas ortograficas
    for e in el.findall(q('proofErr')):
        el.remove(e)
    # marks de pagina renderizada
    for e in list(el.iter(q('lastRenderedPageBreak'))):
        e.getparent().remove(e)
    return el


# ------------------------------------------------------------- construcao

OUT_EL = []


def add(el):
    OUT_EL.append(el)
    return el


def add_norm(i, **kw):
    return add(normalize_p(copy.deepcopy(ORIG[i]), **kw))


def H1(text, pagebreak=False):
    return add(P(text, style='Heading 1', jc='left', before=0, after=240, line=360,
                 bold=True, keepnext=True, pagebreak=pagebreak))


def H2(text):
    return add(P(text, style='Heading 2', jc='left', before=240, after=120, line=360,
                 bold=True, keepnext=True))


def H3(text):
    return add(P(text, style='Heading 3', jc='left', before=180, after=120, line=360,
                 bold=True, keepnext=True))


def BP(text):
    """paragrafo de corpo"""
    return add(P(text, before=0, after=120, line=360))


def BPN(text, numid=1):
    return add(P(text, before=0, after=60, line=360, numbering=numid))


# --- figuras e tabelas -----------------------------------------------------

FIG = {}   # numero -> dict(img=el, caption=str, source=str)
TAB = {}   # numero -> dict(tbl=el, caption=str)

cur_fig = 0
IMG_ORIG = {1: 94, 2: 97, 3: 103, 4: 110, 6: 121, 7: 124, 8: 129, 10: 139,
            12: 156, 14: 166, 15: 171, 16: 186, 17: 189, 18: 199, 19: 202}

for i, el in enumerate(ORIG):
    if el.tag != q('p'):
        continue
    t = text_of(el).strip()
    m = re.match(r'^Figura\s*(\d+)\s*[–-]', t)
    if m and i < 210:
        n = int(m.group(1))
        # mapa explicito: elemento <w:p> com imagem -> numero da figura
        img = IMG_ORIG.get(n)
        if img is not None:
            img = ORIG[img]
        src = ''
        if i + 1 < len(ORIG) and text_of(ORIG[i + 1]).strip().startswith('Fonte:'):
            src = text_of(ORIG[i + 1]).strip()
        FIG[n] = {'img': img, 'caption': t, 'source': src}

# figuras sem imagem no original (5, 9, 11, 13): usar o ficheiro correspondente
from docx.shared import Emu
FALLBACK = {5: ('projecto/imagens/fig_sensor_cor.jpg', 6.0),
            9: ('projecto/imagens/fig_cilindro.jpg', 6.0),
            11: ('projecto/imagens/fig_fonte.jpg', 6.0),
            13: ('projecto/imagens/fig_contactor.jpg', 6.0)}

TAB_ELEM = {1: 57, 2: 218, 3: 272, 4: 282, 5: 312, 6: 319, 7: 322,
            8: 325, 9: 328, 10: 331, 11: 334, 12: 414}
CALC = {'cap': 233, 'tempo': 235, 'correia': 237, 'rotacao': 240, 'reducao': 242,
        'forca': 244, 'potencia': 246, 'motor': 249, 'corrente': 252,
        'queda': 257, 'cilindros': 268, 'fonte': 276, 'energia': 280}
CAP_TEXT = {}
for i, el in enumerate(ORIG):
    if el.tag != q('p'):
        continue
    m = re.match(r'^Tabela\s*(\d+)\s*[–-]', text_of(el).strip())
    if m and int(m.group(1)) not in CAP_TEXT:
        CAP_TEXT[int(m.group(1))] = text_of(el).strip()
for n, idx in TAB_ELEM.items():
    TAB[n] = {'tbl': ORIG[idx], 'caption': CAP_TEXT.get(n, 'Tabela %d' % n)}

FIG_SEQ = []
TAB_SEQ = []
TAB_MAP = {}   # numeracao antiga -> nova


def _add_last_table(tbl_el, title):
    """insere uma tabela ja legendada externamente (sem criar nova legenda)"""
    add(tbl_el)


def caption_p(label, desc, style=None):
    rpr = ('<w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s"/><w:i/><w:iCs/>'
           '<w:color w:val="000000"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr>' % ((TNR,) * 2))
    ppr = ('<w:pPr><w:pStyle w:val="%s"/><w:spacing w:before="60" w:after="60" '
           'w:line="240" w:lineRule="auto"%s/><w:jc w:val="center"/></w:pPr>'
           % (sid(style or ('LegendaTabela' if label == 'Tabela' else 'LegendaFigura')),
              ' w:keepNext="1"' if label == 'Tabela' else ''))
    xml = ('<w:p %s>%s'
           '<w:r>%s<w:t xml:space="preserve">%s </w:t></w:r>'
           '<w:r>%s<w:fldChar w:fldCharType="begin"/></w:r>'
           '<w:r>%s<w:instrText xml:space="preserve"> SEQ %s \\* ARABIC </w:instrText></w:r>'
           '<w:r>%s<w:fldChar w:fldCharType="separate"/></w:r>'
           '<w:r>%s<w:t>%d</w:t></w:r>'
           '<w:r>%s<w:fldChar w:fldCharType="end"/></w:r>'
           '<w:r>%s<w:t xml:space="preserve"> – %s</w:t></w:r>'
           '</w:p>'
           % (NS, ppr, rpr, label, rpr, rpr, label, rpr, rpr,
              len(FIG_SEQ) + 1 if label == 'Figura' else len(TAB_SEQ) + 1, rpr, rpr,
              escape(desc)))
    return parse_xml(xml)


def add_figure(n):
    f = FIG[n]
    if f['img'] is None:
        raise SystemExit('imagem da figura %d nao encontrada' % n)
    img = add(normalize_p(copy.deepcopy(f['img']), after=60))
    cap = add(P(f['caption'], style='LegendaFigura', jc='center', before=60, after=60,
                line=240, italic=True, size=22, keepnext=False))
    if f['source']:
        add(P(short_source(f['source']), style='FonteLegenda', jc='center', before=0, after=180,
              line=240, size=20, italic=True))
    FIG_SEQ.append((n, f['caption']))


def add_table(n, title=None, source='Fonte: Elaborado pelo autor (2026).'):
    """insere tabela com titulo (acima) e fonte (abaixo); devolve a nova numeracao"""
    t = TAB[n]
    if t['tbl'] is None:
        raise SystemExit('tabela %d nao encontrada' % n)
    new_no = len(TAB_SEQ) + 1
    TAB_MAP[n] = new_no
    cap_text = (title or re.sub(r'^Tabela\s*\d+\s*[–-]\s*', '', t['caption']))
    cap_text = re.sub(r'\s*Fonte:.*$', '', cap_text).strip().rstrip('.')
    add(caption_p('Tabela', cap_text))
    tbl_el = copy.deepcopy(t['tbl'])
    add(tbl_el)
    if source:
        add(P(source, style='FonteLegenda', jc='center', before=60, after=180, line=240,
              size=20, italic=True))
    TAB_SEQ.append((new_no, 'Tabela %d – %s.' % (new_no, cap_text)))
    return tbl_el


def add_table_el(tbl_el, title, source='Fonte: Elaborado pelo autor (2026).'):
    new_no = len(TAB_SEQ) + 1
    cap_text = title.strip().rstrip('.')
    add(caption_p('Tabela', cap_text))
    add(tbl_el)
    if source:
        add(P(source, style='FonteLegenda', jc='center', before=60, after=180, line=240,
              size=20, italic=True))
    TAB_SEQ.append((new_no, cap_text))


def add_calc(key, title):
    """tabela de calculo sem legenda propria: recebe titulo novo e numeracao"""
    if key == 'motor':
        # 8.6.9 tem duas tabelas (corrente e binario) -> usa a de binario
        pass
    tbl_el = copy.deepcopy(ORIG[CALC[key]])
    add_table_el(tbl_el, title)
    return tbl_el


def retitle(i, new_text):
    """reconstroi um paragrafo de titulo (negrito) com nova numeracao"""
    el = copy.deepcopy(ORIG[i])
    for child in list(el):
        if child.tag != q('pPr'):
            el.remove(child)
    ppr = el.find(q('pPr'))
    if ppr is None:
        ppr = parse_xml('<w:pPr %s/>' % NS)
        el.insert(0, ppr)
    for tag in ('spacing', 'ind', 'jc', 'rPr', 'pageBreakBefore', 'pStyle'):
        for e in ppr.findall(q(tag)):
            ppr.remove(e)
    ppr.append(parse_xml('<w:keepNext %s/>' % NS))
    ppr.append(parse_xml('<w:spacing %s w:before="240" w:after="120" w:line="360" '
                         'w:lineRule="auto"/>' % NS))
    ppr.append(parse_xml('<w:jc %s w:val="left"/>' % NS))
    ppr.append(parse_xml('<w:rPr %s><w:rFonts w:ascii="%s" w:hAnsi="%s" w:cs="%s"/>'
                         '<w:b/><w:bCs/><w:color w:val="000000"/><w:sz w:val="24"/>'
                         '<w:szCs w:val="24"/></w:rPr>' % (NS, TNR, TNR, TNR)))
    frag = parse_xml('<w:p %s>%s</w:p>' % (NS, runs_xml(new_text, bold=True)))
    for child in list(frag):
        if child.tag != q('pPr'):
            el.append(child)
    return add(el)


# ---------------------------------------------------------------- estilos


def fix_styles(d):
    for name in ('Heading 1', 'Heading 2', 'Heading 3'):
        st = d.styles[name]
        st.font.name = TNR
        st.font.size = Pt(12)
        st.font.bold = True
        st.font.italic = False
        st.font.color.rgb = RGBColor(0, 0, 0)
        pf = st.paragraph_format
        pf.space_before = Pt(12)
        pf.space_after = Pt(6)
        pf.line_spacing = 1.5
        pf.keep_with_next = True
        pf.alignment = WD_ALIGN_PARAGRAPH.LEFT
        rpr = st.element.get_or_add_rPr()
        for e in rpr.findall(q('color')):
            for att in ('themeColor', 'themeShade', 'themeTint'):
                if e.get(q(att)) is not None:
                    del e.attrib[q(att)]
        rf = rpr.find(q('rFonts'))
        if rf is None:
            rf = parse_xml('<w:rFonts %s/>' % NS)
            rpr.insert(0, rf)
        for att in ('ascii', 'hAnsi', 'cs', 'eastAsia'):
            rf.set(q(att), TNR)
    nrm = d.styles['Normal']
    nrm.font.name = TNR
    nrm.font.size = Pt(12)
    nrm_rpr = nrm.element.get_or_add_rPr()
    rf = nrm_rpr.find(q('rFonts'))
    if rf is None:
        rf = parse_xml('<w:rFonts %s/>' % NS)
        nrm_rpr.insert(0, rf)
    for att in ('ascii', 'hAnsi', 'cs', 'eastAsia'):
        rf.set(q(att), TNR)


def add_caption_styles(d):
    for name, keep in (('LegendaFigura', False), ('LegendaTabela', True)):
        try:
            st = d.styles[name]
        except KeyError:
            st = d.styles.add_style(name, WD_STYLE_TYPE.PARAGRAPH)
        st.base_style = d.styles['Normal']
        st.font.name = TNR
        st.font.size = Pt(11)
        st.font.italic = True
        st.font.bold = False
        st.font.color.rgb = RGBColor(0, 0, 0)
        pf = st.paragraph_format
        pf.alignment = WD_ALIGN_PARAGRAPH.CENTER
        pf.space_before = Pt(3)
        pf.space_after = Pt(3)
        pf.line_spacing = 1.0
        pf.keep_with_next = keep
        st.quick_style = True
    try:
        st = d.styles['FonteLegenda']
    except KeyError:
        st = d.styles.add_style('FonteLegenda', WD_STYLE_TYPE.PARAGRAPH)
    st.base_style = d.styles['Normal']
    st.font.name = TNR
    st.font.size = Pt(10)
    st.font.italic = True
    st.font.color.rgb = RGBColor(0, 0, 0)
    pf = st.paragraph_format
    pf.alignment = WD_ALIGN_PARAGRAPH.CENTER
    pf.space_before = Pt(0)
    pf.space_after = Pt(9)
    pf.line_spacing = 1.0
    st.quick_style = True


fix_styles(doc)
add_caption_styles(doc)

# --- bookmarks para as listas de figuras/tabelas ---------------------------

BM = {'id': [1000]}


def add_bookmark(el, name):
    BM['id'][0] += 1
    i = BM['id'][0]
    start = parse_xml('<w:bookmarkStart %s w:id="%d" w:name="%s"/>' % (NS, i, name))
    end = parse_xml('<w:bookmarkEnd %s w:id="%d"/>' % (NS, i))
    ppr = el.find(q('pPr'))
    if ppr is not None:
        ppr.addnext(start)
    else:
        el.insert(0, start)
    el.append(end)


_orig_add_figure = add_figure


def add_figure(n):
    _orig_add_figure(n)
    add_bookmark(OUT_EL[-3], '_RefFig%d' % len(FIG_SEQ))


_orig_add_table = add_table
_orig_add_table_el = add_table_el


def add_table(n, title=None, source='Fonte: Elaborado pelo autor (2026).'):
    _orig_add_table(n, title, source)
    add_bookmark(OUT_EL[-3], '_RefTab%d' % len(TAB_SEQ))   # [caption, tbl, source]


def add_table_el(tbl_el, title, source='Fonte: Elaborado pelo autor (2026).'):
    _orig_add_table_el(tbl_el, title, source)
    add_bookmark(OUT_EL[-3], '_RefTab%d' % len(TAB_SEQ))

# ==========================================================================
#  ELEMENTOS PRE-TEXTUAIS
# ==========================================================================

COVER = re.compile(r'INSTITUTO INDUSTRIAL DE MATUNDO')

# --- capa (ORIG 0..12) -----------------------------------------------------
for i in range(0, 13):
    el = ORIG[i]
    if el.tag == q('p'):
        t = text_of(el).strip()
        if list(el.iter('{%s}drawing' % W)):
            el = copy.deepcopy(el)
            ppr = el.find(q('pPr'))
            if ppr is None:
                ppr = parse_xml('<w:pPr %s/>' % NS)
                el.insert(0, ppr)
            for tag in ('jc', 'spacing', 'pStyle', 'rPr'):
                for e in ppr.findall(q(tag)):
                    ppr.remove(e)
            for frag in ('<w:spacing w:before="0" w:after="240"/>', '<w:jc w:val="center"/>'):
                ppr.append(parse_xml('<root %s>%s</root>' % (NS, frag))[0])
            add(el)
            continue
        if t.startswith('INSTITUTO') or t.startswith('Qualificação') or t.startswith('Título do módulo') \
                or t.startswith('Título do Módulo') or t.startswith('Formando') or t.startswith('Supervisores') \
                or t.startswith('REGINALDO') or t.startswith('NELSON') or t.startswith('Tete,'):
            add(normalize_p(copy.deepcopy(el), jc='center', after=120))
            continue
        if t.startswith('AUTOMAÇÃO INDUSTRIAL'):
            add(P(t, jc='center', before=360, after=360, line=360, bold=True, size=28))
            continue
    add(copy.deepcopy(el))

# --- folha de aprovacao (ORIG 13..25) --------------------------------------
add(pagebreak())
for i in range(13, 26):
    el = ORIG[i]
    if el.tag != q('p'):
        add(copy.deepcopy(el))
        continue
    t = text_of(el).strip()
    if not t:
        add(P('', after=120))
    elif t.startswith('AUTOMAÇÃO INDUSTRIAL') and i > 14:
        add(P(t, jc='center', before=240, after=240, line=360, bold=True))
    elif t == 'JÚRI':
        add(P('JÚRI', jc='center', before=360, after=240, line=360, bold=True))
    else:
        add(normalize_p(copy.deepcopy(el), jc='center', after=120))

# --- DEDICATORIA -----------------------------------------------------------
H1('DEDICATÓRIA', pagebreak=True)
for txt in [
    'Dedico este trabalho aos meus pais, pelo apoio constante e pelo esforço que tornaram possível a minha formação.',
    'Aos meus irmãos e à minha família, pela paciência e pelo incentivo ao longo de todo o curso.',
    'Aos meus colegas e formadores do curso de Electricidade de Manutenção Industrial, que acompanharam de perto '
    'a execução deste projecto, e a todos os que contribuíram, de alguma forma, para que este trabalho fosse concluído.',
]:
    BP(txt)

# --- AGRADECIMENTOS --------------------------------------------------------
H1('AGRADECIMENTOS', pagebreak=True)
for txt in [
    'Agradeço ao Instituto Industrial de Matundo pela formação técnica recebida e pela disponibilidade das '
    'instalações e dos equipamentos utilizados no desenvolvimento deste projecto.',
    'Aos meus supervisores, Nelson Rufino e António Denja, pela orientação técnica, pelas correcções e pelo '
    'acompanhamento permanente durante a concepção, o dimensionamento e a simulação do sistema.',
    'Aos docentes das disciplinas de automação industrial, electricidade e electrónica, pelos conhecimentos '
    'transmitidos e pelo apoio na utilização dos softwares de simulação CADe_SIMU e PC_SIMU.',
    'Aos meus colegas de curso, pela troca de ideias e pelo apoio mútuo nas actividades práticas, e à minha '
    'família, pelo suporte e pela confiança depositada ao longo de toda a formação.',
]:
    BP(txt)

# --- RESUMO ---------------------------------------------------------------
H1('RESUMO', pagebreak=True)
BP('O presente trabalho apresenta a concepção, o dimensionamento e a simulação de um sistema automatizado de '
   'separação e classificação de produtos numa empresa de logística. A triagem manual é o ponto de maior esforço, '
   'custo e erro do processo: o operador lê a etiqueta, compara a cor, estima o tamanho e transporta o volume, '
   'centenas de vezes por turno. Foram identificados sete problemas — erro de encaminhamento, ritmo variável, '
   'custo de mão-de-obra, risco de lesão, contagem pouco fiável, danificação da mercadoria e falta de '
   'rastreabilidade — e adoptou-se a separação por cor e por tamanho em simultâneo. O sistema é constituído por '
   'uma esteira de 3 m accionada por um motorredutor de 90 W a 0,10 m/s, sensores OMRON, um CLP Siemens SIMATIC '
   'S7-1200, duas electroválvulas de 5/2 vias e dois cilindros de duplo efeito. Realizaram-se os cálculos '
   'mecânicos, eléctricos, pneumáticos e energéticos, os esquemas de potência e de comando e a validação da '
   'lógica Ladder em CADe_SIMU e PC_SIMU. O investimento estimado é de 61.425,00 MT, para 6 produtos por minuto '
   'e um consumo de 1,35 kWh/dia.')
BP('**Palavras-chave:** automação industrial; logística; esteira transportadora; sensores; CLP; separação de produtos.')

# --- ABSTRACT -------------------------------------------------------------
H1('ABSTRACT', pagebreak=True)
BP('This work presents the design, dimensioning and simulation of an automated sorting and classification system '
   'for a logistics company. Manual sorting is the stage with the highest effort, cost and error rate: the '
   'operator reads the label, compares the colour, estimates the size and carries the parcel, hundreds of times '
   'per shift. Seven problems were identified — misrouting, variable throughput, labour cost, injury risk, '
   'unreliable counting, damaged goods and lack of traceability — and simultaneous sorting by colour and size was '
   'adopted. The system consists of a 3 m conveyor driven by a 90 W gear motor at 0.10 m/s, OMRON sensors, a '
   'Siemens SIMATIC S7-1200 PLC, two 5/2-way solenoid valves and two double-acting cylinders. Mechanical, '
   'electrical, pneumatic and energy calculations were carried out, power and control diagrams were drawn and '
   'the Ladder logic was validated in CADe_SIMU and PC_SIMU. The estimated investment is 61,425.00 MT for 6 '
   'products per minute and 1.35 kWh/day.')
BP('**Keywords:** industrial automation; logistics; conveyor belt; sensors; PLC; product sorting.')

# --- LISTA DE ABREVIATURAS E SIGLAS ---------------------------------------
H1('LISTA DE ABREVIATURAS E SIGLAS', pagebreak=True)
ABREV = [
    ('AC', 'Corrente alternada (Alternating Current)'),
    ('ATS', 'Chave de transferência automática (Automatic Transfer Switch)'),
    ('CADe_SIMU', 'Software de simulação de esquemas eléctricos de comando'),
    ('CLP', 'Controlador Lógico Programável'),
    ('DC', 'Corrente contínua (Direct Current)'),
    ('DJ', 'Disjuntor'),
    ('EPI', 'Equipamento de Protecção Individual'),
    ('I/O', 'Entradas e saídas (Inputs/Outputs)'),
    ('IEC', 'Comissão Electrotécnica Internacional (International Electrotechnical Commission)'),
    ('IIM', 'Instituto Industrial de Matundo'),
    ('KM', 'Contactor de potência'),
    ('MT', 'Metical, moeda de Moçambique'),
    ('PE', 'Condutor de protecção (terra)'),
    ('PLC', 'Programmable Logic Controller (ver CLP)'),
    ('RFID', 'Identificação por radiofrequência (Radio Frequency Identification)'),
    ('RT', 'Relé térmico'),
    ('SFC', 'Sensor de fim de curso'),
    ('WMS', 'Sistema de gestão de armazém (Warehouse Management System)'),
]
for sigla, desc in ABREV:
    add(P('**%s** — %s' % (sigla, desc), jc='left', after=60, line=360, indent=0))

# --- LISTA DE FIGURAS / TABELAS (campos) ----------------------------------
H1('LISTA DE FIGURAS', pagebreak=True)
add(field_p(' TOC ' + chr(92) + 'h ' + chr(92) + 'z ' + chr(92) + 'c "Figura" ',
            'Lista de figuras (actualizar campo no Word: Ctrl+A e F9).'))
H1('LISTA DE TABELAS', pagebreak=True)
add(field_p(' TOC ' + chr(92) + 'h ' + chr(92) + 'z ' + chr(92) + 'c "Tabela" ',
            'Lista de tabelas (actualizar campo no Word: Ctrl+A e F9).'))

# --- SUMARIO (indice) ------------------------------------------------------
H1('ÍNDICE', pagebreak=True)
add(field_p(' TOC ' + chr(92) + 'o "1-2" ' + chr(92) + 'h ' + chr(92) + 'z ' + chr(92) + 'u ',
            'Índice automático (actualizar campo no Word: Ctrl+A e F9).'))

# ==========================================================================
#  1 - INTRODUCAO
# ==========================================================================
H1('1-Introdução', pagebreak=True)
add_norm(27); add_norm(28); add_norm(29)
BP('O trabalho segue a estrutura definida para os projectos integrativos: o problema e as hipóteses (capítulos 4 '
   'e 5) conduzem aos objectivos (6), à fundamentação teórica (7) e à metodologia com o memorial de cálculos (8); '
   'seguem-se os resultados esperados (9), o cronograma (10), o orçamento (11), as recomendações (12), a '
   'conclusão (13), as referências (14) e os elementos pós-textuais (15).')

# ==========================================================================
#  2 - TEMA E TITULO DO PROJECTO
# ==========================================================================
H1('2-Tema e Título do projecto')
H2('2.1-Tema')
BP('**Automação industrial aplicada à separação e classificação de produtos em empresas de logística.**')
BP('O tema situa-se na automação industrial aplicada à logística, concretamente nas operações de movimentação, '
   'identificação, classificação e separação de mercadoria na zona de triagem de um armazém: a integração '
   'coordenada de sensores, de um CLP, de accionamentos eléctricos e de actuadores pneumáticos para executar uma '
   'tarefa repetitiva com ritmo constante, critério uniforme e registo da operação.')
H2('2.2-Título')
BP('**Instalação de um sistema automatizado para separação e classificação de produtos através de uma esteira '
   'transportadora em processos logísticos.**')
BP('O título identifica o objecto técnico (sistema automatizado de separação e classificação), o elemento central '
   'da solução (a esteira transportadora) e o contexto de aplicação (processos logísticos).')
H2('2.3-Relação entre o tema, o curso e o projecto integrativo')
BP('O projecto integra os conteúdos do curso de Electricidade de Manutenção Industrial: máquinas eléctricas '
   '(motorredutor), instalações eléctricas e aparelhagem de protecção, sensores, automação e controlo (CLP e '
   'programação Ladder) e pneumática (electroválvulas e cilindros), aplicados a um problema real de logística.')

# ==========================================================================
#  3 - JUSTIFICATIVA
# ==========================================================================
H1('3-Justificativa')
add_norm(35); add_norm(36)
H2('3.1-Delimitação')
add_norm(39)

H2('3.2-Relevância')
add_norm(41); add_norm(42)
BP('Do ponto de vista social, o projecto contribui para a redução do risco de lesões músculo-esqueléticas '
   'associadas ao manuseamento repetido de volumes e para a valorização do posto de trabalho, que passa de '
   'execução manual para supervisão. Do ponto de vista institucional, demonstra a aplicação dos conteúdos do '
   'curso a um problema real do sector logístico, servindo de referência para trabalhos futuros da mesma área.')

H2('3.3-Viabilidade')
add_norm(44); add_norm(45)
BP('A viabilidade operacional assenta na simplicidade de operação e de manutenção: a operação resume-se à marcha '
   'e à paragem e a manutenção limita-se à limpeza das lentes, à tensão da correia, à pressão de ar e às ligações '
   'eléctricas.')

# ==========================================================================
#  4 - PROBLEMA
# ==========================================================================
H1('4-Problema')
add_norm(47)
for k in range(48, 55):
    add_norm(k)
BP('Cada um destes problemas dá origem a uma questão de investigação (Q1–Q7), a que corresponde uma hipótese no '
   'capítulo 5. As sete convergem numa única questão central:')
BP('Como conceber um sistema automatizado, baseado numa esteira transportadora, em sensores OMRON e num CLP, '
   'capaz de identificar a presença, a cor e o tamanho de cada produto e de o encaminhar automaticamente para o '
   'destino correcto, reduzindo o erro humano, estabilizando o ritmo de triagem e registando a contagem de '
   'mercadoria processada?')
add_table(1, 'Correspondência entre os problemas, as questões de investigação, as hipóteses e as soluções adoptadas no projecto')
# a legenda antiga (ORIG 58) e substituida pela legenda com campo SEQ

# ==========================================================================
#  5 - FORMULACAO DE HIPOTESES
# ==========================================================================
H1('5-Formulação de hipóteses')
add_norm(60)
for k in range(61, 65):
    add_norm(k)
BP('Adoptada a separação por cor e por tamanho, as hipóteses operacionais que respondem às sete questões são as '
   'seguintes:')
for k in range(65, 71):
    add_norm(k, after=60)
BP('As hipóteses H1 a H4 verificam-se pela comparação das alternativas (7.13) e as hipóteses 1 a 7 pela simulação '
   '(8.8), segundo os indicadores da Tabela 1.')

# ==========================================================================
#  6 - OBJECTIVOS
# ==========================================================================
H1('6-Objectivos')
H2('6.1-Geral')
add_norm(73)
H2('6.2-Específicos')
for k in range(75, 85):
    if ORIG[k].tag == q('p') and text_of(ORIG[k]).strip():
        add_norm(k, after=60)

# ==========================================================================
#  7 - FUNDAMENTACAO TEORICA OU REVISAO DA LITERATURA
# ==========================================================================
FIG_MAP = {}
_orig_add_figure2 = add_figure


def short_source(src):
    """Fonte da figura em forma curta: o link completo consta da Tabela 25 e das Referencias."""
    t = re.sub(r'\s*[Dd]ispon[íi]vel em:.*$', '', src).strip()
    t = re.sub(r',?\s*[Cc]onsultado em.*$', '', t).strip()
    t = t.rstrip(' .,;')
    if 'http' in t:
        t = 'Elaborado pelo autor (2026)'
        return t + '.'
    return t + '. Ligação na Tabela 25.'


def add_figure(n):
    global FIG_MAP
    new_no = len(FIG_SEQ) + 1
    FIG_MAP[n] = new_no
    f = FIG[n]
    if f['img'] is None:
        if n not in FALLBACK:
            raise SystemExit('imagem da figura %d nao encontrada' % n)
        path, width_cm = FALLBACK[n]
        tmp = doc.add_paragraph()
        tmp.add_run().add_picture(os.path.abspath(path), width=Emu(int(width_cm * 360000)))
        pic_el = copy.deepcopy(tmp._p)
        body.remove(tmp._p)
    else:
        pic_el = copy.deepcopy(f['img'])
    # limitar tamanho: largura <= 11,5 cm e altura <= 8,0 cm (mantendo proporcao)
    _ext = pic_el.find('.//' + '{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}extent')
    if _ext is not None:
        _cx, _cy = int(_ext.get('cx')), int(_ext.get('cy'))
        MAXW, MAXH = 11.5 * 360000, 8.0 * 360000
        if _cx > MAXW or _cy > MAXH:
            _f = min(MAXW / float(_cx), MAXH / float(_cy))
            _nx, _ny = int(_cx * _f), int(_cy * _f)
            for _tag in ('extent', 'docPr'):
                pass
            _ext.set('cx', str(_nx)); _ext.set('cy', str(_ny))
            for _e in pic_el.iter('{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}ext'):
                _e.set('cx', str(_nx)); _e.set('cy', str(_ny))
            for _e in pic_el.iter('{http://schemas.openxmlformats.org/drawingml/2006/main}ext'):
                _e.set('cx', str(_nx)); _e.set('cy', str(_ny))
            for _e in pic_el.iter('{http://schemas.openxmlformats.org/drawingml/2006/main}off'):
                pass
    pic_el = normalize_p(pic_el, after=60)
    pic_el = add(pic_el)
    h = pic_el.find('.//' + '{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}inline')
    print('  [fig %d] imagem %s' % (n, 'ok' if list(pic_el.iter('{%s}blip' % A)) else 'AUSENTE'))
    desc = re.sub(r'^Figura\s*\d+\s*[–-]\s*', '', f['caption']).strip()
    cap_el = add(caption_p('Figura', desc))
    if f['source']:
        add(P(f['source'], style='FonteLegenda', jc='center', before=0, after=180,
              line=240, size=20, italic=True))
    FIG_SEQ.append((new_no, 'Figura %d – %s' % (new_no, desc)))
    add_bookmark(cap_el, '_RefFig%d' % new_no)


def add_bodies(i0, i1, after=120):
    for k in range(i0, i1):
        if ORIG[k].tag != q('p'):
            continue
        t = text_of(ORIG[k]).strip()
        if not t:
            continue
        if re.match(r'^(Fonte:|Figura\s*\d+|Tabela\s*\d+)', t):
            continue
        if list(ORIG[k].iter('{%s}drawing' % W)):
            continue
        if re.match(r'^\d+[\.\-]', t) and len(t) < 120:
            continue
        add_norm(k, after=after)


H1('7-Fundamentação Teórica ou Revisão da Literatura (R.L)')
add_norm(87)

H2('7.1-Conceito de automação industrial')
add_bodies(89, 90)

H2('7.2-A automação aplicada à logística')
add_bodies(91, 92)

H2('7.3-Sistemas de transporte por correia')
add_bodies(93, 94)
add_figure(1)
add_figure(2)

H2('7.4-A triagem manual de mercadoria: descrição e dificuldades')
add_bodies(181, 182)
for k in range(182, 186):
    add_norm(k, after=60)
add_figure(6)
add_figure(7)

H2('7.5-Motorredutor eléctrico')
add_bodies(102, 103)
add_figure(3)

H2('7.6-Sensores industriais')
add_bodies(107, 108)
H3('7.6.1-Sensores ópticos')
add_bodies(109, 110)
add_figure(4)
H3('7.6.2-Sensor de cor')
add_bodies(114, 115)
add_figure(5)
H3('7.6.3-Detecção e classificação por tamanho')
add_bodies(120, 121)

H2('7.7-Controlador Lógico Programável (CLP)')
add_bodies(128, 129)
add_figure(8)

H2('7.8-Actuadores pneumáticos')
add_bodies(133, 134)
add_figure(9)
H3('7.8.1-Electroválvulas pneumáticas')
add_bodies(138, 139)
add_figure(10)

H2('7.9-Aparelhagem eléctrica de comando e protecção')
add_bodies(147, 148)
H3('7.9.1-Fonte de alimentação')
add_bodies(149, 150)
add_figure(11)
H3('7.9.2-Disjuntor')
add_bodies(155, 156)
add_figure(12)
H3('7.9.3-Contactor')
add_bodies(160, 161)
add_figure(13)
H3('7.9.4-Relé térmico')
add_bodies(165, 166)
add_figure(14)
H3('7.9.5-Botões de comando')
add_bodies(170, 171)
add_figure(15)

H2('7.10-Integração dos componentes e sistema de comando e controlo')
add_bodies(143, 144)
add_bodies(145, 146)

H2('7.11-Segurança em sistemas automatizados')
add_bodies(175, 176)

H2('7.12-Manutenção de sistemas automatizados')
add_bodies(177, 178)

H2('7.13-Princípio de funcionamento adoptado: do problema à solução')
add_bodies(194, 195)
add_figure(18)
add_figure(19)

# ==========================================================================
#  8 - METODOLOGIA
# ==========================================================================
H1('8-Metodologia')
add_norm(207)
BP('A metodologia descreve o tipo de pesquisa (8.1), os métodos (8.2) e as técnicas de recolha de dados (8.3), '
   'caracteriza o processo e o material necessário (8.4 e 8.5) e apresenta o memorial de cálculos (8.6), o '
   'funcionamento do circuito (8.7) e a validação por simulação (8.8).')

H2('8.1-Tipo de pesquisa')
add_norm(209)

H2('8.2-Métodos utilizados')
for k in range(211, 214):
    add_norm(k, after=60)

H2('8.3-Técnicas de recolha de dados')
for k in range(215, 217):
    add_norm(k, after=60)

H2('8.4-Inquérito na instituição e caracterização do processo')
BP('Antes de dimensionar qualquer componente caracterizou-se o processo de triagem tal como é executado hoje: '
   'operações da zona de triagem, critérios de separação usados pela empresa (cor e tamanho), dificuldades '
   'apontadas pelos operadores e constrangimentos do local (espaço, alimentação eléctrica e rede de ar '
   'comprimido). Fixaram-se assim os requisitos — 6 produtos por minuto, três destinos, 0,10 m/s e 2 kg por '
   'volume — e as condições de fronteira: correia de 3 m por 0,40 m, alimentação de 220 V / 50 Hz e comando a '
   '24 V DC. Estes valores são a base dos cálculos de 8.6.')

H2('8.5-Levantamento do material necessário')
BP('O levantamento do material necessário à montagem e à execução do projecto consta da Tabela 2: meios de '
   'cálculo e desenho, catálogos e normas de referência e software de simulação.')
add_table(2, 'Materiais e equipamentos utilizados no desenvolvimento do projecto')

H2('8.6-Memorial de cálculos e dimensionamento')

H3('8.6.1-Definição dos dados e parâmetros do projecto')
for k in range(221, 232):
    if ORIG[k].tag == q('p') and text_of(ORIG[k]).strip() and not re.match(r'^\d', text_of(ORIG[k]).strip()):
        add_norm(k, after=60)

H3('8.6.2-Cálculo da capacidade de transporte')
add_calc('cap', 'Cálculo da capacidade de transporte')
H3('8.6.3-Cálculo do tempo de percurso e do espaçamento entre produtos')
add_calc('tempo', 'Cálculo do tempo de percurso e do espaçamento entre produtos')
H3('8.6.4-Dimensionamento da correia e do rolo de accionamento')
add_calc('correia', 'Dimensionamento da correia e do rolo de accionamento')
H3('8.6.5-Cálculo da velocidade de rotação do rolo')
add_calc('rotacao', 'Cálculo da velocidade de rotação do rolo')
H3('8.6.6-Determinação da relação de redução do redutor')
add_calc('reducao', 'Determinação da relação de redução do redutor')
H3('8.6.7-Cálculo da força de tracção e do binário de accionamento')
add_calc('forca', 'Cálculo da força de tracção e do binário de accionamento')
H3('8.6.8-Cálculo da potência mecânica necessária')
add_calc('potencia', 'Cálculo da potência mecânica necessária')
H3('8.6.9-Selecção do motor eléctrico e do redutor')
add_calc('motor', 'Verificação do binário disponível no veio de saída do motorredutor')
add_norm(250, after=120)
H3('8.6.10-Cálculo da corrente nominal do motor')
add_calc('corrente', 'Cálculo da corrente nominal do motor')
H3('8.6.11-Dimensionamento dos cabos e condutores eléctricos')
add_norm(255, after=120)
H3('8.6.12-Verificação da queda de tensão')
add_calc('queda', 'Verificação da queda de tensão no cabo de alimentação')
H3('8.6.13-Selecção dos dispositivos de protecção e comando')
for k in range(260, 265):
    add_norm(k, after=60)
H3('8.6.14-Dimensionamento do circuito de comando e alimentação dos sensores')
add_norm(266, after=120)
H3('8.6.15-Dimensionamento dos actuadores de separação e classificação')
add_calc('cilindros', 'Dimensionamento dos cilindros pneumáticos de separação')
add_norm(270, after=120)
H3('8.6.16-Determinação das entradas e saídas (I/O) do CLP')
add_table_el(copy.deepcopy(ORIG[272]), 'Mapeamento das entradas e saídas digitais do CLP')
add_norm(274, after=120)
H3('8.6.17-Dimensionamento da fonte de alimentação do sistema de controlo')
add_calc('fonte', 'Dimensionamento da fonte de alimentação do sistema de controlo')
add_norm(278, after=120)
H3('8.6.18-Estimativa do consumo de energia eléctrica')
add_calc('energia', 'Estimativa do consumo de energia eléctrica')
H3('8.6.19-Verificação final dos parâmetros de funcionamento e segurança')
add_table_el(copy.deepcopy(ORIG[282]), 'Síntese dos parâmetros finais de funcionamento e dimensionamento')

H2('8.7-Funcionamento do circuito e lógica de controlo')
add_norm(285)
for k in range(286, 290):
    add_norm(k, after=60)

H2('8.8-Validação por simulação')
BP('A simulação decorreu em duas fases: em CADe_SIMU ensaiaram-se o circuito de potência, o circuito de comando '
   'com auto-retenção e o programa Ladder; em PC_SIMU montou-se a planta virtual, confirmando-se a cadência de 6 '
   'produtos por minuto, a contagem das unidades e a lógica de confirmação dos actuadores (o ciclo só avança '
   'depois do recuo completo do cilindro).')

# ==========================================================================
#  9 - RESULTADOS ESPERADOS
# ==========================================================================
H1('9-Resultados Esperados')
add_norm(292)
H2('9.1-Solução técnica proposta')
add_norm(294)
H2('9.2-Identificação, classificação e separação automatizada')
add_norm(296)
H2('9.3-Desempenho eléctrico e eficiência energética')
add_norm(298)
H2('9.4-Segurança e fiabilidade operacional')
add_norm(300)
H2('9.5-Validação e simulação do sistema')
add_norm(302)
H2('9.6-Limitações da solução e trabalhos futuros')
BP('A solução resolve o essencial do problema, mas não é universal: a configuração por cor e tamanho só é válida '
   'enquanto o critério de triagem se mantiver nesses dois parâmetros, e a correia de 3 m serve uma zona de '
   'triagem de pequena dimensão. Como trabalhos futuros prevêem-se quatro evoluções: leitura de código de barras '
   'ou RFID, para identificação individual (hipótese H4); pesagem dinâmica com célula de carga sob a correia; '
   'ligação ao sistema de gestão de armazém (WMS) para receber a contagem em tempo real; e registo de falhas no '
   'CLP, para auditoria e melhoria contínua.')

# ==========================================================================
#  10 - CRONOGRAMA
# ==========================================================================
H1('10-Cronograma')
add_norm(311)
add_table_el(copy.deepcopy(ORIG[312]), 'Cronograma de execução das actividades do projecto')

# ==========================================================================
#  11 - ORCAMENTO
# ==========================================================================
H1('11-Orçamento')
add_norm(317)
H2('11.1-Recursos humanos')
add_table_el(copy.deepcopy(ORIG[319]), 'Orçamento de recursos humanos')
H2('11.2-Materiais de consumo')
add_table_el(copy.deepcopy(ORIG[322]), 'Orçamento de materiais de consumo')
H2('11.3-Equipamentos')
add_table_el(copy.deepcopy(ORIG[325]), 'Orçamento de equipamentos e componentes de automação')
H2('11.4-Recursos de informática')
add_table_el(copy.deepcopy(ORIG[328]), 'Orçamento de recursos de informática e documentação')
H2('11.5-Transporte')
add_table_el(copy.deepcopy(ORIG[331]), 'Orçamento de transporte e logística')
H2('11.6-Orçamento total')
add_table_el(copy.deepcopy(ORIG[334]), 'Síntese geral do orçamento do projecto')
BP('O valor total do projecto é de 61.425,00 MT, sendo 45.150,00 MT (73,5 %) relativos a equipamentos e '
   'componentes de automação. Este é o valor de referência utilizado no capítulo 3 (viabilidade) e no capítulo 13 '
   '(conclusão).')

# ==========================================================================
#  12 - RECOMENDACOES
# ==========================================================================
H1('12-Recomendações')
H2('12.1-Recomendações técnicas')
add_norm(339, after=120)
H2('12.2-Recomendações de manutenção')
for k in range(342, 346):
    add_norm(k, after=60)
H2('12.3-Recomendações de segurança')
for k in range(347, 351):
    add_norm(k, after=60)
BP('Sugere-se a adopção de um plano de manutenção preventiva com periodicidade diária (correia e lentes), '
   'semanal (pressão de ar e electroválvulas), mensal (ligações eléctricas e relé térmico) e anual (motorredutor '
   'e estrutura).')

# ==========================================================================
#  13 - CONCLUSAO
# ==========================================================================
H1('13-Conclusão')
add_norm(353, after=120)
add_norm(355, after=120)
add_norm(356, after=120)
BP('Os resultados confirmam as hipóteses do capítulo 5: a identificação por cor e por tamanho (H1 a H3) elimina a '
   'decisão manual, o encaminhamento pneumático (4) garante a cadência, a lógica no CLP (5) altera-se sem mexer '
   'na cablagem, o contador (6) dá a contagem por destino e o registo associado (7) cria a base da '
   'rastreabilidade. As grandezas do capítulo 8 resumem-se na Tabela 17 e a arquitectura final está na Figura 17.')
BP('Conclui-se que a solução responde aos objectivos de concepção, dimensionamento e simulação, com viabilidade '
   'técnica e potencial de aplicação em bancadas didácticas e em processos logísticos.')

# ==========================================================================
#  14 - REFERENCIAS
# ==========================================================================
H1('14-Referências')
BP('Referências por ordem alfabética, segundo as normas em uso no Instituto.')
for k in range(392, 405):
    if ORIG[k].tag == q('p') and text_of(ORIG[k]).strip():
        add_norm(k, after=60)

# ==========================================================================
#  15 - ELEMENTOS POS-TEXTUAIS
# ==========================================================================
H1('15-Elementos pós-textuais')
H2('15.1-Apêndices')
BP('Apêndice A – Esquema eléctrico de potência e de comando e lógica Ladder do CLP, simulados em CADe_SIMU e '
   'PC_SIMU.')
for el in ORIG[409:412]:
    if el.tag == q('p') and list(el.iter('{%s}drawing' % W)):
        add(normalize_p(copy.deepcopy(el), after=60))
add(caption_p('Figura', 'Esquema eléctrico de potência e de comando e lógica Ladder do CLP, simulados em '
                        'CADe_SIMU e PC_SIMU'))
FIG_SEQ.append((len(FIG_SEQ) + 1, 'Esquema eléctrico de potência e de comando e lógica Ladder do CLP'))
add(P('Fonte: Elaborado pelo autor (2026).', style='FonteLegenda', jc='center', before=0, after=180,
      line=240, size=20, italic=True))

H2('15.2-Anexos')
BP('Anexo A – Catálogo técnico de referência do motorredutor eléctrico de indução 5IK90GU com redutor da série '
   '5GN, consultado para a selecção do accionamento e verificável na ligação indicada.')
_img19 = parse_xml(
    '<w:p %s><w:pPr/>'
    '<w:r><w:drawing xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/></w:r></w:p>' % NS)
_dp = doc.add_paragraph()
_dp.add_run().add_picture(os.path.abspath('projecto/imagens/fig_catalogo.jpg'), width=Emu(int(6.0 * 360000)))
_img19 = copy.deepcopy(_dp._p)
doc.element.body.remove(_dp._p)
add(normalize_p(_img19, after=60))
add(caption_p('Figura', 'Catálogo técnico do motorredutor de indução 5IK90GU (90 W) com redutor da série '
                        '5GN, utilizado na selecção do accionamento'))
FIG_SEQ.append((len(FIG_SEQ) + 1, 'Catálogo técnico do motorredutor 5IK90GU com redutor 5GN'))
add(P('Fonte: https://5ororwxhiiqojij.leadongcdn.com/LS-5IK90-5GU-aidlqBqmKinSRoqjqkrlpj.pdf',
      style='FonteLegenda', jc='center', before=0, after=180, line=240, size=20, italic=True))

BP('Anexo B – Origem das imagens e ligações (links) utilizadas no projecto, para verificação e consulta pelo '
   'leitor.')
add(caption_p('Tabela', 'Origem das imagens e ligações (links) utilizadas no projecto'))
TBL_ORIG = copy.deepcopy(ORIG[414])
_rows = TBL_ORIG.findall(q('tr'))
FIG_IN_COL = ['Fig. 1 e 2', 'Fig. 5', 'Fig. 6', 'Fig. 7', 'Fig. 3', 'Fig. 4', 'Fig. 8', 'Fig. 9',
              'Fig. 10', 'Fig. 11', 'Fig. 12', 'Fig. 13', 'Fig. 14', 'Fig. 15']


def _set_cell(tc, text):
    p_el = tc.find(q('p'))
    for r in p_el.findall(q('r')):
        p_el.remove(r)
    p_el.append(parse_xml('<w:r %s><w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s"/><w:sz w:val="20"/>'
                          '<w:szCs w:val="20"/></w:rPr><w:t xml:space="preserve">%s</w:t></w:r>'
                          % (NS, TNR, TNR, escape(text))))


_rows = TBL_ORIG.findall(q('tr'))
for idx, tr in enumerate(_rows[1:1 + len(FIG_IN_COL)]):
    tcs = tr.findall(q('tc'))
    if tcs:
        _set_cell(tcs[0], FIG_IN_COL[idx])

# ultima linha original: esquema electrico, que passou a ser a Figura 18
_tc = _rows[-1].findall(q('tc'))
_set_cell(_tc[0], 'Fig. 16 e 17')
_set_cell(_tc[1], 'Fluxograma do sistema e arquitectura de comando e controlo')
_set_cell(_tc[2], 'Elaborado pelo autor (2026)')

_tr2 = copy.deepcopy(_rows[-1])
_set_cell(_tr2.findall(q('tc'))[0], 'Fig. 18')
_set_cell(_tr2.findall(q('tc'))[1], 'Esquema eléctrico de potência e de comando e lógica Ladder do CLP')
_set_cell(_tr2.findall(q('tc'))[2], 'Elaborado pelo autor (2026)')
_rows[-1].addnext(_tr2)

_tr3 = copy.deepcopy(_tr2)
_set_cell(_tr3.findall(q('tc'))[0], 'Fig. 19')
_set_cell(_tr3.findall(q('tc'))[1], 'Catálogo técnico do motorredutor de indução 5IK90GU com redutor 5GN')
_set_cell(_tr3.findall(q('tc'))[2], 'https://5ororwxhiiqojij.leadongcdn.com/LS-5IK90-5GU-aidlqBqmKinSRoqjqkrlpj.pdf')
_tr2.addnext(_tr3)


# ordenar as linhas de dados pela numeracao das figuras
def _first_fig(tr):
    t = ''.join(x.text or '' for x in tr.findall(q('tc'))[0].iter(q('t')))
    m = re.search(r'(\d+)', t)
    return int(m.group(1)) if m else 999


_all = TBL_ORIG.findall(q('tr'))
hd = _all[0]
datas = sorted(_all[1:], key=_first_fig)
for tr in _all[1:]:
    TBL_ORIG.remove(tr)
for tr in datas:
    TBL_ORIG.append(tr)
add(TBL_ORIG)
add(P('Fonte: Elaborado pelo autor (2026).', style='FonteLegenda', jc='center', before=60, after=180,
      line=240, size=20, italic=True))



# --- numeracao nas paginas de conteudo (seccao 2) --------------------------
FOOTER_CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml'
footer_xml = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    '<w:ftr xmlns:w="%s" xmlns:r="%s">'
    '<w:p><w:pPr><w:pStyle w:val="Footer"/><w:jc w:val="center"/>'
    '<w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s"/><w:sz w:val="22"/></w:rPr></w:pPr>'
    '<w:r><w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s"/><w:sz w:val="22"/></w:rPr>'
    '<w:fldChar w:fldCharType="begin"/></w:r>'
    '<w:r><w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s"/><w:sz w:val="22"/></w:rPr>'
    '<w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>'
    '<w:r><w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s"/><w:sz w:val="22"/></w:rPr>'
    '<w:fldChar w:fldCharType="separate"/></w:r>'
    '<w:r><w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s"/><w:sz w:val="22"/></w:rPr><w:t>2</w:t></w:r>'
    '<w:r><w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s"/><w:sz w:val="22"/></w:rPr>'
    '<w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>'
    % ((W, R) + (TNR, TNR) * 6))

fpart = Part(PackURI('/word/footer2.xml'), FOOTER_CT, footer_xml.encode('utf-8'), doc.part.package)
frid = doc.part.relate_to(fpart, RT.FOOTER)

# rodape da seccao de conteudo (ultima seccao)
for e in SECTPR.findall(q('footerReference')):
    SECTPR.remove(e)
SECTPR.insert(0, parse_xml('<w:footerReference %s w:type="default" r:id="%s"/>' % (NS, frid)))

# primeira seccao (pre-textual) termina antes do capitulo 1 e nao numera paginas
first_sec = copy.deepcopy(SECTPR)
for e in first_sec.findall(q('footerReference')):
    first_sec.remove(e)
wrap = parse_xml('<w:p %s><w:pPr/></w:p>' % NS)
wrap.find(q('pPr')).append(first_sec)
i_intro = [i for i, e in enumerate(OUT_EL) if text_of(e).startswith('1-Introdu')][0]
OUT_EL.insert(i_intro, wrap)

# ==========================================================================
#  MONTAGEM FINAL
# ==========================================================================
body = doc.element.body
for el in list(body):
    body.remove(el)
for el in OUT_EL:
    body.append(el)
body.append(SECTPR)

# fontes das figuras: forma curta (link completo na Tabela 25 e nas Referencias)
for el in body:
    if el.tag != q('p'):
        continue
    ppr = el.find(q('pPr'))
    st = ppr.find(q('pStyle')) if ppr is not None else None
    if st is None or st.get(q('val')) != 'FonteLegenda':
        continue
    t = text_of(el)
    if 'http' not in t and 'Dispon' not in t and 'dispon' not in t:
        continue
    txt = short_source(t)
    for r in el.findall(q('r')):
        el.remove(r)
    el.append(parse_xml('<w:r %s><w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s"/><w:i/><w:sz w:val="20"/>'
                        '<w:szCs w:val="20"/></w:rPr><w:t xml:space="preserve">%s</w:t></w:r>'
                        % (NS, TNR, TNR, escape(txt))))

# ---------------------------------------------------- correccao de remissoes
REPL = [
    ('(ver secção 3)', '(ver capítulo 4)'),
    ('hipóteses de solução (secção 4)', 'hipóteses de solução (capítulo 5)'),
    ('(secção 10)', '(capítulo 11)'),
    ('apresentados na secção 10', 'apresentados no capítulo 11'),
    ('sete problemas da secção 3', 'sete problemas do capítulo 4'),
    ('os sete problemas identificados na secção 3', 'os sete problemas identificados no capítulo 4'),
    ('(ver secção 8.6)', '(ver secção 9.6)'),
    ('(secção 7.11)', '(secção 7.13)'),
    ('(secção 8.12)', '(secção 8.8)'),
    ('apresentado na Tabela 3', 'apresentado na Tabela 14'),
    ('indicadores definidos na Tabela 1', 'indicadores definidos na Tabela 1'),
]
for p in body.iter(q('p')):
    for t in p.iter(q('t')):
        if not t.text:
            continue
        s = t.text
        for a, b in REPL:
            s = s.replace(a, b)
        if s != t.text:
            t.text = s



# ------------------------------------------------ actualizar campos ao abrir
settings = doc.settings.element
if settings.find(q('updateFields')) is None:
    settings.append(parse_xml('<w:updateFields %s w:val="true"/>' % NS))

doc.save(OUT)
print('OK ->', OUT)
print('paragrafos:', len(doc.paragraphs), '| figuras:', len(FIG_SEQ), '| tabelas:', len(TAB_SEQ))
for n, c in FIG_SEQ:
    print('  F%-2d %s' % (n, c[:80]))
for n, c in TAB_SEQ:
    print('  T%-2d %s' % (n, c[:80]))
