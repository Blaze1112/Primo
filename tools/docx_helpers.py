# -*- coding: utf-8 -*-
"""Funções auxiliares para reescrever o relatório sem perder formatação."""
import copy, os, re
from docx.shared import Cm, Pt
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
from docx.text.paragraph import Paragraph

W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
A = '{http://schemas.openxmlformats.org/drawingml/2006/main}'
R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
WP = '{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}'


def style_rpr(doc, p):
    stv = p._p.find('.//' + W + 'pStyle')
    sid = stv.get(W + 'val') if stv is not None else None
    for st in doc.styles:
        if st.element.get(W + 'styleId') == sid:
            rpr = st.element.find(W + 'rPr')
            return copy.deepcopy(rpr) if rpr is not None else None
    return None


def clone_ppr(p):
    ppr = p._p.find(W + 'pPr')
    return copy.deepcopy(ppr) if ppr is not None else None


def set_text(doc, p, text):
    ppr = p._p.find(W + 'pPr')
    sr = style_rpr(doc, p)
    for child in list(p._p):
        if child is not ppr:
            p._p.remove(child)
    run = p.add_run()
    if sr is not None:
        run._r.insert(0, sr)
    run.text = text
    return p


def replace_number_in_caption(p, prefix, new_n):
    """Troca só o número dentro do texto, mantendo os runs e a formatação."""
    runs = [r for r in p.runs]
    if not runs:
        return False
    full = ''.join(r.text for r in runs)
    m = re.match(r'^(\s*)' + prefix + r'\s+(\d+)(.*)$', full, re.S)
    if not m:
        return False
    new = m.group(1) + prefix + ' ' + str(new_n) + m.group(3)
    # manter formatação do primeiro run: colocar tudo nele
    runs[0].text = new
    for r in runs[1:]:
        r.text = ''
    return True


def new_paragraph(after_par, template_par=None, ppr=None, style=None):
    p = OxmlElement('w:p')
    pp = ppr if ppr is not None else (clone_ppr(template_par) if template_par is not None else None)
    if pp is not None:
        for tag in ('lastRenderedPageBreak',):
            for e in pp.findall('.//' + W + tag):
                e.getparent().remove(e)
        p.append(pp)
    elif style:
        pp = OxmlElement('w:pPr')
        ps = OxmlElement('w:pStyle'); ps.set(W + 'val', style)
        pp.append(ps); p.append(pp)
    after_par._p.addnext(p)
    return Paragraph(p, after_par._parent)


def add_rich(doc, after_par, lead, rest, template_par, bold_lead=True):
    par = new_paragraph(after_par, template_par=template_par)
    sr = style_rpr(doc, template_par)
    r1 = par.add_run()
    if sr is not None:
        r1._r.insert(0, copy.deepcopy(sr))
    r1.bold = bold_lead
    r1.text = lead
    r2 = par.add_run()
    if sr is not None:
        r2._r.insert(0, copy.deepcopy(sr))
    r2.text = rest
    return par


def add_plain(doc, after_par, text, template_par):
    par = new_paragraph(after_par, template_par=template_par)
    sr = style_rpr(doc, template_par)
    r = par.add_run()
    if sr is not None:
        r._r.insert(0, copy.deepcopy(sr))
    r.text = text
    return par


def insert_figure(doc, anchor, image_path, caption, source, width_cm=15.0,
                  caption_tpl=None, source_tpl=None):
    par = new_paragraph(anchor, ppr=_center_ppr(anchor))
    run = par.add_run()
    run.add_picture(os.path.abspath(image_path), width=Cm(width_cm))
    cap = new_paragraph(par, template_par=caption_tpl)
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    sr = style_rpr(doc, caption_tpl)
    r = cap.add_run()
    if sr is not None:
        r._r.insert(0, copy.deepcopy(sr))
    r.bold = True
    r.text = caption
    last = cap
    if source:
        src = new_paragraph(cap, template_par=source_tpl)
        src.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
        sr2 = style_rpr(doc, source_tpl)
        b = src.add_run()
        if sr2 is not None:
            b._r.insert(0, copy.deepcopy(sr2))
        b.bold = True
        b.text = 'Fonte: '
        rest = src.add_run()
        if sr2 is not None:
            rest._r.insert(0, copy.deepcopy(sr2))
        rest.text = source
        last = src
    return last


def _center_ppr(template_par):
    ppr = clone_ppr(template_par)
    if ppr is None:
        ppr = OxmlElement('w:pPr')
    for ps in ppr.findall(W + 'pStyle'):
        ppr.remove(ps)
    for kn in ppr.findall(W + 'keepNext'):
        ppr.remove(kn)
    for jc in ppr.findall(W + 'jc'):
        ppr.remove(jc)
    jc = OxmlElement('w:jc'); jc.set(W + 'val', 'center')
    ppr.append(jc)
    sp = ppr.find(W + 'spacing')
    if sp is None:
        sp = OxmlElement('w:spacing'); ppr.insert(0, sp)
    sp.set(W + 'line', '240'); sp.set(W + 'lineRule', 'auto')
    return ppr


def add_table(doc, anchor, rows, widths_cm, header=True, font_pt=9.5,
              caption=None, caption_tpl=None, style='Table Grid'):
    tbl = doc.add_table(rows=len(rows), cols=len(rows[0]))
    tbl.style = style
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    tbl.autofit = False
    for ri, row in enumerate(rows):
        for ci, val in enumerate(row):
            cell = tbl.cell(ri, ci)
            cell.width = Cm(widths_cm[ci])
            p = cell.paragraphs[0]
            p.paragraph_format.space_after = Pt(1)
            p.paragraph_format.space_before = Pt(1)
            p.paragraph_format.line_spacing = 1.0
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT
            run = p.add_run(str(val))
            run.font.size = Pt(font_pt)
            run.font.name = 'Times New Roman'
            run._element.rPr.rFonts.set(qn('w:eastAsia'), 'Times New Roman')
            if header and ri == 0:
                run.bold = True
                shd = OxmlElement('w:shd')
                shd.set(qn('w:val'), 'clear'); shd.set(qn('w:color'), 'auto')
                shd.set(qn('w:fill'), 'EDF2F8')
                cell._tc.get_or_add_tcPr().append(shd)
    anchor._p.addnext(tbl._tbl)
    last = None
    if caption:
        cap = new_paragraph_from_element(tbl._tbl, template_par=caption_tpl, doc=doc)
        cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        sr = style_rpr(doc, caption_tpl)
        r = cap.add_run()
        if sr is not None:
            r._r.insert(0, copy.deepcopy(sr))
        r.italic = True
        r.text = caption
        last = cap
    return last or tbl


def new_paragraph_from_element(after_el, template_par=None, ppr=None, doc=None):
    p = OxmlElement('w:p')
    pp = ppr if ppr is not None else (clone_ppr(template_par) if template_par is not None else None)
    if pp is not None:
        p.append(pp)
    after_el.addnext(p)
    return Paragraph(p, template_par._parent if template_par is not None else None)


def drop_empty_between(start_par, end_par):
    el = start_par._p.getnext()
    body = start_par._p.getparent()
    while el is not None and el is not end_par._p:
        nxt = el.getnext()
        if el.tag == W + 'p':
            txt = ''.join(t.text or '' for t in el.iter(W + 't'))
            has_obj = el.find('.//' + W + 'drawing') is not None
            has_pagebr = any(br.get(W + 'type') == 'page' for br in el.iter(W + 'br'))
            if not txt.strip() and not has_obj and not has_pagebr:
                body.remove(el)
        el = nxt


def collapse_blank_runs(doc, keep_before_headings=True):
    """Elimina parágrafos vazios consecutivos, mantendo um antes de títulos."""
    body = doc.element.body
    prev_blank = False
    for el in list(body):
        if el.tag != W + 'p':
            prev_blank = False
            continue
        txt = ''.join(t.text or '' for t in el.iter(W + 't'))
        has_obj = el.find('.//' + W + 'drawing') is not None
        has_sect = el.find('.//' + W + 'sectPr') is not None
        has_pagebr = any(br.get(W + 'type') == 'page' for br in el.iter(W + 'br'))
        if txt.strip() or has_obj or has_sect or has_pagebr:
            prev_blank = False
            continue
        # é vazio
        if prev_blank:
            body.remove(el)
        else:
            prev_blank = True


def para_by_prefix(doc, prefix, start=0):
    for i, p in enumerate(doc.paragraphs):
        if i < start:
            continue
        if p.text.strip().startswith(prefix):
            return p
    return None


def find_paragraph(doc, predicate):
    for p in doc.paragraphs:
        if predicate(p):
            return p
    return None


def split_image_caption(doc, par, caption_text):
    """Separa uma imagem que está no mesmo parágrafo da legenda:
    cria um parágrafo só com a imagem (centrado) e deixa a legenda no original."""
    from docx.shared import Cm
    runs_with_img = []
    for r in list(par._p.findall(W + 'r')):
        if r.find('.//' + A + 'blip') is not None:
            runs_with_img.append(r)
    if not runs_with_img:
        return None
    img_par = OxmlElement('w:p')
    img_par.append(_center_ppr(par))
    for r in runs_with_img:
        par._p.remove(r)
        img_par.append(r)
    par._p.addprevious(img_par)
    set_text(doc, par, caption_text)
    return Paragraph(img_par, par._parent)
