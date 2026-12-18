# -*- coding: utf-8 -*-
"""Etapa 2: imagens embutidas (Figuras 1-19), legendas e fontes corrigidas."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import docx_helpers as H
from docx import Document
from docx.shared import Cm
from docx.text.paragraph import Paragraph

MEDIA = 'projecto/imagens'
M = lambda n: os.path.abspath(os.path.join(MEDIA, n))
A_ = H.A; W_ = H.W; R_ = H.R; WP_ = H.WP

doc = Document('/tmp/stage1.docx')
paras = doc.paragraphs

def find(prefix):
    cands = [p for p in paras if p.text.strip().startswith(prefix)]
    for p in cands:
        if len(p.text.strip()) > len(prefix) + 3:
            return p
    if cands:
        return cands[0]
    raise KeyError(prefix)

def next_with_image(p, steps=12):
    el = p._p.getnext(); n = 0
    while el is not None and n < steps:
        if el.tag == W_ + 'p' and el.find('.//' + A_ + 'blip') is not None:
            return Paragraph(el, p._parent)
        el = el.getnext(); n += 1
    raise KeyError('imagem depois de ' + p.text[:40])

def next_para(p, steps=6):
    el = p._p.getnext(); n = 0
    while el is not None and n < steps:
        if el.tag == W_ + 'p':
            return Paragraph(el, p._parent)
        el = el.getnext(); n += 1
    raise KeyError('parágrafo depois de ' + p.text[:40])

def embed(par, image_path, width_cm):
    image_path = os.path.abspath(image_path)
    blip = next(b for b in par._p.iter(A_ + 'blip'))
    link = blip.get(R_ + 'link')
    rid, img = doc.part.get_or_add_image(image_path)
    if link:
        blip.attrib.pop(R_ + 'link', None)
    blip.set(R_ + 'embed', rid)
    inline = blip
    while inline is not None and inline.tag not in (WP_ + 'inline', WP_ + 'anchor'):
        inline = inline.getparent()
    iw, ih = img.px_width, img.px_height
    cx = int(width_cm * 360000); cy = int(cx * ih / iw)
    if inline is not None:
        ex = inline.find(WP_ + 'extent'); ex.set('cx', str(cx)); ex.set('cy', str(cy))
        for e in inline.iter(A_ + 'ext'):
            e.set('cx', str(cx)); e.set('cy', str(cy))
    for sr in list(par._p.iter(A_ + 'srcRect')):
        sr.getparent().remove(sr)
    return par

CAP = find('Figura 1 – Transportador')
SRC = find('Fonte: mk Technology')

def redo_section(body_prefix, image, width, caption, source, split=False):
    """Substitui a imagem da secção e reescreve legenda e fonte."""
    body = find(body_prefix)
    imgp = next_with_image(body)
    cap = imgp if split else next_para(imgp)
    if split:
        imgp = H.split_image_caption(doc, cap, caption)
    else:
        H.set_text(doc, cap, caption)
    embed(imgp, image, width)
    src = next_para(cap)
    if src.text.strip().startswith('Fonte'):
        H.set_text(doc, src, 'Fonte: ' + source)
        return src
    return cap

# ---------------------------------------------------------- Figuras 1 e 2
s = redo_section('Os transportadores de correia', M('fig_transportador.jpg'), 14.5,
    'Figura 1 – Transportador de correia industrial: correia, rolos de apoio, estrutura e sistema de accionamento.',
    'Dockstar Industrial, Conveyor System (fotografia de uma linha de transporte de caixas e contentores numa unidade logística), disponível em: https://dockstarindustrial.com/glossary/conveyor-system. Consultado em 17 de Novembro de 2026.')
H.insert_figure(doc, s, M('fig_esteira_logistica.jpg'),
    'Figura 2 – Linha de triagem de encomendas numa empresa de logística: a esteira conduz os volumes até às rampas de descarga, uma por destino.',
    'Scaletronic Global, Cross Belt Sorter Chutes (fotografia de um sistema de triagem num centro de distribuição), disponível em: https://scaletronicglobal.com/what-is-a-cross-belt-sorter/. Consultado em 17 de Novembro de 2026.',
    15.0, CAP, SRC)

# ---------------------------------------------------------- Figura 3
redo_section('O motorredutor é um conjunto', M('fig_motorredutor.jpg'), 10.0,
    'Figura 3 – Motorredutor de corrente alternada de 90 W, com redutor incorporado (relação de redução 75:1) e veio de saída.',
    'Catálogo do motorredutor de indução 5IK90GU (90 W, 220 V, 50/60 Hz) com redutor da série 5GN, disponível em: https://www.nbleisonmotor.com/90W-Ac-Induction-Motor-pd6023204.html. Consultado em 17 de Novembro de 2026.')

# ---------------------------------------------------------- Figura 4
redo_section('Os sensores ópticos utilizam a luz', M('fig_sensor_optico.jpg'), 7.5,
    'Figura 4 – Sensor fotoeléctrico OMRON E3Z (emissor e receptor no mesmo corpo, alcance até 1 m): detecta a presença do produto sem contacto físico.',
    'OMRON, sensor fotoeléctrico E3Z-D82 (fotografia de produto), disponível em: https://industrial.omron.eu/en/products/E3Z-D82-2M. Consultado em 17 de Novembro de 2026.')

# ---------------------------------------------------------- Figura 5 (imagem no mesmo parágrafo)
redo_section('O sensor de cor identifica', M('fig_sensor_cor.jpg'), 6.5,
    'Figura 5 – Sensor de detecção de cor OMRON E3S-DC, com lente frontal e regulação de sensibilidade.',
    'OMRON, Color Mark Photoelectric Sensor E3S-DC (fotografia de produto), disponível em: https://automation.omron.com/en/us/products/family/E3S-DC. Consultado em 17 de Novembro de 2026.',
    split=True)

# ---------------------------------------------------------- Figuras 6 e 7 (secção 6.8)
p6 = H.insert_figure(doc, next_para(find('6.8. Detecção e classificação')), M('fig_triagem_manual.jpg'),
    'Figura 6 – Triagem manual de mercadoria: o operador lê a etiqueta, compara a cor, avalia o tamanho e transporta cada volume até ao destino.',
    'Cisco-Eagle, Manual pallet handling (fotografia de operador a triar caixas junto a uma linha de transporte), disponível em: https://www.cisco-eagle.com/blog/2023/04/13/targeted-warehouse-automation-manual-pallet-handling/. Consultado em 17 de Novembro de 2026.',
    12.5, CAP, SRC)
H.insert_figure(doc, p6, M('fig_triagem_automatica.jpg'),
    'Figura 7 – A mesma operação automatizada: os volumes são encaminhados automaticamente para a rampa do seu destino, sem decisão humana.',
    'Scaletronic Global, Cross Belt Sorter with plastic bags (fotografia de triagem automática num centro de distribuição), disponível em: https://scaletronicglobal.com/what-is-a-cross-belt-sorter/. Consultado em 17 de Novembro de 2026.',
    15.0, CAP, SRC)

# ---------------------------------------------------------- Figura 8
redo_section('O CLP é um equipamento', M('fig_clp.jpg'), 8.0,
    'Figura 8 – Controlador Lógico Programável Siemens SIMATIC S7-1200, CPU 1212C (8 entradas digitais a 24 V DC e 6 saídas por relé).',
    'Siemens, SIMATIC S7-1200 – Controlador lógico programável (fotografia de produto), disponível em: https://www.siemens.com/global/en/products/automation/systems/industrial/plc/s7-1200.html. Consultado em 17 de Novembro de 2026.')

# ---------------------------------------------------------- Figura 9 (imagem no mesmo parágrafo)
redo_section('Os actuadores pneumáticos transformam', M('fig_cilindro.jpg'), 7.0,
    'Figura 9 – Cilindro pneumático de duplo efeito, diâmetro de 16 mm e curso de 500 mm, com haste roscada e amortecedores de fim de curso.',
    'FESTO, cilindro pneumático de duplo efeito de 16 mm de diâmetro (família DSBC, imagem de catálogo), disponível em: https://www.festo.com/. Consultado em 17 de Novembro de 2026.',
    split=True)

# ---------------------------------------------------------- Figura 10
redo_section('As electroválvulas controlam', M('fig_electrovalvula.jpg'), 8.5,
    'Figura 10 – Electroválvula pneumática SMC da série SY (5/2 vias, 24 V DC), com piloto manual e ligação eléctrica por conector.',
    'SMC, electroválvula SY7120-5LZD-02 (fotografia de produto), disponível em: https://ph.rs-online.com/web/p/pneumatic-solenoid-valves/8852313. Consultado em 17 de Novembro de 2026.')

# ---------------------------------------------------------- Figura 11
redo_section('A fonte de alimentação converte', M('fig_fonte.jpg'), 7.5,
    'Figura 11 – Fonte de alimentação para calha DIN DR-45-24: entrada 100–240 V AC, saída 24 V DC / 2 A (48 W).',
    'RWRAPS, DR-45-24 — Industrial 45 W, 24 V, 2 A, DIN Rail Single Output Power Supply (fotografia de produto), disponível em: https://amazon.com/Industrial-DR-45-24-Single-Output-Supply/dp/B0CWD5R4FV. Consultado em 17 de Novembro de 2026.')

# ---------------------------------------------------------- Figura 12
redo_section('O disjuntor é um dispositivo de protecção', M('fig_disjuntor.jpg'), 6.0,
    'Figura 12 – Disjuntor bipolar Schneider Electric Acti9 iC60N, com dois pólos protegidos e curva C.',
    'Schneider Electric, Acti9 iC60N – disjuntor bipolar 2P (fotografia de produto), disponível em: https://www.se.com/uk/en/product/A9F44263/acti9-ic60n-2p-63a-c-miniature-circuit-breaker. Consultado em 17 de Novembro de 2026.')

# ---------------------------------------------------------- Figura 13
redo_section('O contactor é um dispositivo electromecânico', M('fig_contactor.jpg'), 8.0,
    'Figura 13 – Contactor eléctrico Schneider Electric TeSys, com contactos de potência e contactos auxiliares para o circuito de comando.',
    'Schneider Electric, TeSys LC1D95 (fotografia de produto), disponível em: https://www.se.com/ (gama TeSys) e https://liesa.com.ar/shop/22423-contactor-lc1d-3p-9a-24vcc-4kw-1na1nc-schneider-electric-69244. Consultado em 17 de Novembro de 2026.')

# ---------------------------------------------------------- Figura 14
redo_section('O relé térmico protege motores', M('fig_rele.jpg'), 7.5,
    'Figura 14 – Relé térmico Schneider Electric LRE05, gama de regulação 0,63–1 A (ajustado para a corrente nominal do motor, 0,79 A).',
    'Schneider Electric, EasyTeSys Protect LRE05 – relé térmico 0,63–1 A (fotografia de produto), disponível em: https://www.components247.com/product/schneider-lre05-thermal-overload-relay/. Consultado em 17 de Novembro de 2026.')

# ---------------------------------------------------------- Figura 15 (duas imagens remotas -> uma)
btn = next_with_image(find('Os botões de comando permitem'))
img2 = next_with_image(btn, steps=3)
cap15 = next_para(img2)
src15 = next_para(cap15)
img2._p.getparent().remove(img2._p)
wrappers = []
for b in list(btn._p.iter(A_ + 'blip')):
    r = b
    while r is not None and r.tag != W_ + 'r':
        r = r.getparent()
    if r is not None and r not in wrappers:
        wrappers.append(r)
for r in wrappers:
    btn._p.remove(r)
btn.add_run().add_picture(M('fig_comando.jpg'), width=Cm(9.5))
H.set_text(doc, cap15, 'Figura 15 – Caixa de comando com botoneira de marcha (verde), botoneira de paragem (vermelha) e botão de emergência tipo cogumelo.')
H.set_text(doc, src15, 'Fonte: caixa de comando com botoneiras de marcha, paragem e emergência tipo cogumelo (gama Harmony XALD/XALK), disponível em: https://www.se.com/. Consultado em 17 de Novembro de 2026.')

# ---------------------------------------------------------- remover título vazio
for p in list(paras):
    if p.style.name == 'Heading 3' and not p.text.strip() and p._p.find('.//' + A_ + 'blip') is None:
        p._p.getparent().remove(p._p)

doc.save('/tmp/stage2.docx')
print('figuras 1-15 ok')
