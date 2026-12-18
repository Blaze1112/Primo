# -*- coding: utf-8 -*-
"""Etapa 3: tabelas novas, secção 8.6, referências, tabela de links, renumeração."""
import os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import docx_helpers as H
from docx import Document
from docx.text.paragraph import Paragraph

MEDIA = 'projecto/imagens'
M = lambda n: os.path.abspath(os.path.join(MEDIA, n))
W_ = H.W
doc = Document('/tmp/stage2.docx')

def P(prefix):
    for p in doc.paragraphs:
        t = p.text.strip()
        if t.startswith(prefix) and len(t) > len(prefix) + 2 and p._p.find('.//' + W_ + 'drawing') is None:
            return p
    for p in doc.paragraphs:
        if p.text.strip().startswith(prefix):
            return p
    raise KeyError(prefix)

CAP = P('Figura 1 – Transportador')
BODY = P('A fundamentação teórica permitiu identificar')
BULLET = P('P1 — Erro humano')

def heading_like(template, text, insert_after=None):
    p = H.new_paragraph(insert_after if insert_after is not None else template,
                        template_par=template)
    sr = H.style_rpr(doc, template)
    r = p.add_run()
    if sr is not None:
        r._r.insert(0, sr)
    r.bold = True
    r.text = text
    return p

# =================================================== renumeração das tabelas antigas
OLD_TABLES = [
 ('Tabela 10 – Síntese geral', 11),
 ('Tabela 9 – Orçamento de transporte', 10),
 ('Tabela 8 – Orçamento de recursos de informática', 9),
 ('Tabela 7 – Orçamento de equipamentos', 8),
 ('Tabela 6 – Orçamento de materiais de consumo', 7),
 ('Tabela 5 – Orçamento de recursos humanos', 6),
 ('Tabela 4 – Cronograma', 5),
 ('Tabela 3 – Síntese dos parâmetros', 4),
 ('Tabela 2 – Mapeamento das entradas', 3),
 ('Tabela 1 – Materiais e equipamentos', 2),
]
for cap_old, novo in OLD_TABLES:
    alvo = P(cap_old)
    H.replace_number_in_caption(alvo, 'Tabela', novo)
print('tabelas antigas renumeradas')

# =================================================== 6.17 e 6.18
h_ref = P('6.16. Síntese da fundamentação teórica')
# a síntese da 6.16 é o parágrafo seguinte ao título: as novas secções entram depois dela
sintese = P('A fundamentação teórica permitiu identificar')
h1 = heading_like(h_ref, '6.17. O problema da triagem manual nas empresas de logística', insert_after=sintese)
cur = H.add_plain(doc, h1, 'Antes de desenhar qualquer solução é necessário descrever o processo tal como acontece hoje. Numa empresa de logística, a mercadoria é descarregada do camião, conferida contra a guia de remessa, colocada numa zona de triagem e separada por destino, por tipo de cliente ou por tipo de embalagem; só depois é paletizada e expedida. Em muitas empresas a triagem é ainda integralmente manual, o que dá origem ao conjunto de problemas identificado na secção 3. Ao processo manual associam-se, ainda, quatro dificuldades estruturais:', BODY)
for lead, rest in [
 ('Falta de normalização das embalagens: ', 'chegam caixas de fornecedores diferentes, com cores, tamanhos e etiquetas diferentes, o que obriga o operador a decidir caso a caso.'),
 ('Crescimento do volume de encomendas: ', 'o comércio electrónico aumentou o número de volumes pequenos e de destinos diferentes por dia, com prazos de entrega cada vez mais curtos.'),
 ('Rotatividade de pessoal: ', 'a triagem é uma tarefa repetitiva e fisicamente exigente, pelo que os operadores mudam com frequência e o treino tem de ser refeito.'),
 ('Dificuldade de medição: ', 'sem contagem automática não é possível saber quantas unidades por hora são triadas, nem qual é o custo real por encomenda.'),
]:
    cur = H.add_rich(doc, cur, lead, rest, BULLET)
cur = H.insert_figure(doc, cur, M('fig_triagem_manual.jpg'),
    'Figura 16 – Zona de triagem manual: o operador retira os volumes da linha e decide o destino, um a um.',
    'Cisco-Eagle, Manual pallet handling, disponível em: https://www.cisco-eagle.com/blog/2023/04/13/targeted-warehouse-automation-manual-pallet-handling/. Consultado em 17 de Novembro de 2026.', 12.5, CAP, CAP)
cur = H.insert_figure(doc, cur, M('fig_triagem_automatica.jpg'),
    'Figura 17 – Zona de triagem automatizada: os volumes são identificados por sensores e encaminhados por desviadores pneumáticos para as rampas de destino.',
    'Scaletronic Global, Cross Belt Sorter with plastic bags, disponível em: https://scaletronicglobal.com/what-is-a-cross-belt-sorter/. Consultado em 17 de Novembro de 2026.', 15.0, CAP, CAP)
cur = H.add_plain(doc, cur, 'A comparação entre a Figura 16 e a Figura 17 mostra o essencial do projecto: a correia já existe nas duas situações, mas só na segunda é que o sistema sabe, por si, para onde vai cada volume. É essa capacidade de decidir que transforma uma esteira numa solução de triagem automatizada.', BODY)

h2 = heading_like(cur, '6.18. Do problema à solução: princípio de funcionamento adoptado')
cur = H.add_plain(doc, h2, 'A solução adoptada consiste em retirar ao operador a decisão repetitiva e entregá-la a um CLP. O produto entra na correia, é detectado pelo sensor de presença B1, a sua cor é lida pelo sensor SC1 e a sua altura — logo, o seu tamanho — é avaliada pelo sensor B2. O CLP compara as três informações com os critérios programados e comanda a electroválvula correspondente, que acciona o cilindro pneumático que empurra o produto para a rampa do destino correcto. O ciclo termina com a confirmação do fim de curso e o incremento do contador. O funcionamento organiza-se em quatro blocos:', BODY)
for lead, rest in [
 ('Informação (sensores): ', 'B1 responde à pergunta «chegou algum produto?»; SC1 responde a «de que cor é?»; B2 responde a «é grande ou pequeno?».'),
 ('Decisão (CLP): ', 'a lógica Ladder cruza a cor e o tamanho e escolhe um de três destinos possíveis; é neste ponto que os sete problemas da secção 3 são resolvidos.'),
 ('Acção (actuadores): ', 'o contactor KM1 mantém a correia em movimento; as electroválvulas EV1 e EV2 accionam os cilindros 1 e 2, que desviam o produto para as rampas.'),
 ('Verificação (retorno de informação): ', 'os fins de curso SFC1 e SFC2 confirmam o recuo do cilindro e o contador regista a peça processada; sem esta confirmação o ciclo não avança.'),
]:
    cur = H.add_rich(doc, cur, lead, rest, BULLET)
cur = H.insert_figure(doc, cur, M('fig_fluxo.png'),
    'Figura 18 – Fluxograma do sistema: da recepção da mercadoria ao encaminhamento pelos três destinos.',
    'Elaborado pelo autor (2026).', 15.0, CAP, CAP)
cur = H.insert_figure(doc, cur, M('fig_arquitetura.png'),
    'Figura 19 – Arquitectura de comando e controlo: entradas (sensores e botoneiras), controlo (CLP e fonte de alimentação) e saídas (motor, electroválvulas e sinalizadores).',
    'Elaborado pelo autor (2026), a partir do mapeamento de entradas e saídas do CLP apresentado na Tabela 3.', 15.0, CAP, CAP)
print('6.17/6.18 ok')

# =================================================== Tabela 5 (problema -> solução)
q = P('Como conceber um sistema automatizado')
add_after = q
rows = [
 ['N.º', 'Problema identificado', 'Hipótese / solução adoptada', 'Componente ou função', 'Indicador de sucesso'],
 ['P1', 'Erro humano de encaminhamento', 'Identificação automática por cor e por tamanho', 'SC1 + B2 + lógica do CLP', 'Zero trocas de destino por leitura'],
 ['P2', 'Ritmo variável', 'Movimento contínuo a velocidade fixa', 'Motorredutor 90 W (0,10 m/s)', '6 produtos/min constantes'],
 ['P3', 'Custo elevado de mão-de-obra', 'O sistema passa a decidir a triagem', 'CLP + sensores OMRON', 'Menos operadores na triagem'],
 ['P4', 'Risco de lesão músculo-esquelética', 'Eliminar o levantamento e o transporte manual', 'Esteira + cilindros pneumáticos', 'Trabalho de supervisão, sem esforço'],
 ['P5', 'Ausência de contagem fiável', 'Contador no programa do CLP', 'Contador interno + sinalizadores H1', 'Contagem por destino em cada turno'],
 ['P6', 'Danificação da mercadoria', 'Encaminhamento suave por empurrador pneumático', 'Cilindros de 16 mm a 5 bar', 'Menos quedas e amolgadelas'],
 ['P7', 'Falta de rastreabilidade', 'Registo de cada passagem e do seu destino', 'CLP + base de dados (fase 2)', 'Histórico de unidades por destino'],
]
H.add_table(doc, add_after, rows, [1.1, 3.4, 4.2, 3.4, 2.9], font_pt=8.5,
            caption='Tabela 1 – Correspondência entre os problemas da secção 3, as hipóteses da secção 4 e as soluções adoptadas no projecto. Fonte: Elaborado pelo autor (2026).',
            caption_tpl=CAP)
print('tabela 5 ok')

# =================================================== 8.6 limitações
empty_h = None
for cand in doc.paragraphs:
    if cand.style.name == 'Heading 1' and not cand.text.strip():
        empty_h = cand
        break
anchor = empty_h if empty_h is not None else P('9. CRONOGRAMA')
h3 = heading_like(anchor, '8.6. Limitações da solução e trabalhos futuros')
cur = H.add_plain(doc, h3, 'A solução proposta resolve o essencial do problema, mas não é universal. A configuração por cor e tamanho só é válida enquanto o critério de triagem da empresa se mantiver nesses dois parâmetros; se a empresa passar a separar por código de barras, por peso ou por cliente, o sistema tem de ser reprogramado ou ampliado. Além disso, a correia de 3 m e a capacidade de 6 produtos por minuto são adequadas a uma zona de triagem de pequena dimensão, não a um centro de distribuição de grande escala.', BODY)
for lead, rest in [
 ('Leitura de código de barras ou RFID: ', 'acrescentar um leitor industrial em série com o CLP permitiria identificar cada encomenda individualmente e obter rastreabilidade completa (hipótese H4).'),
 ('Pesagem dinâmica: ', 'uma célula de carga sob a correia permitiria separar também por peso, cobrindo embalagens do mesmo tamanho e da mesma cor.'),
 ('Ligação ao sistema de gestão (WMS): ', 'enviar a contagem de cada destino para o software da empresa daria informação em tempo real sobre o progresso da triagem.'),
 ('Registo de falhas: ', 'memorizar no CLP as peças não conformes e o motivo permitiria auditar o processo e melhorá-lo de forma contínua.'),
]:
    cur = H.add_rich(doc, cur, lead, rest, BULLET)
if empty_h is not None:
    empty_h._p.getparent().remove(empty_h._p)
print('8.6 ok')

# =================================================== conclusão: fechar o problema
conc = None
for p_ in doc.paragraphs:
    if p_.text.strip().startswith('O presente projecto permitiu desenvolver'):
        conc = p_
        break
if conc is not None:
    H.add_plain(doc, conc, 'Em síntese, o sistema concebido responde aos sete problemas identificados na secção 3: retira ao operador a decisão repetitiva de triagem (P1 e P4), impõe um ritmo constante de 6 produtos por minuto (P2), reduz a dependência de mão-de-obra na triagem (P3), conta automaticamente as unidades processadas (P5), encaminha os volumes sem os deixar cair (P6) e deixa registada a passagem de cada produto, criando a base para a rastreabilidade futura (P7). A solução não é, ainda assim, um sistema de triagem de grande escala — essa evolução está descrita na secção 8.6.', BODY)
print('conclusao ok')

# =================================================== referências novas
ref_last = P('INSTITUTO INDUSTRIAL DE MATUNDO. Guião')
cur = ref_last
for r in [
 'DOCKSTAR INDUSTRIAL. Conveyor System: tipos e aplicações. 2025. Disponível em: https://dockstarindustrial.com/glossary/conveyor-system. Acesso em: 17 nov. 2026.',
 'SCALETRONIC GLOBAL. What is a Cross Belt Sorter? 2023. Disponível em: https://scaletronicglobal.com/what-is-a-cross-belt-sorter/. Acesso em: 17 nov. 2026.',
 'SMC CORPORATION. Pneumatic Solenoid Valves SY Series — Catalogue. Tóquio: SMC, 2024.',
 'SCHNEIDER ELECTRIC. EasyTeSys Protect — Relés térmicos LRE. Rueil-Malmaison: Schneider Electric, 2025.',
 'SIEMENS AG. SIMATIC S7-1200 — System Manual. Nuremberga: Siemens, 2024.',
]:
    cur = H.add_plain(doc, cur, r, ref_last)
print('referencias ok')

# =================================================== Tabela 12 (links)
cur2 = P('Catálogos técnicos de referência')
rows = [
 ['Figura', 'Conteúdo', 'Ligação (link) consultada'],
 ['Fig. 1 e 2', 'Transportador de correia / linha de triagem', 'https://dockstarindustrial.com/glossary/conveyor-system · https://scaletronicglobal.com/what-is-a-cross-belt-sorter/'],
 ['Fig. 3', 'Motorredutor de 90 W com redutor 5GN', 'https://www.nbleisonmotor.com/90W-Ac-Induction-Motor-pd6023204.html'],
 ['Fig. 4', 'Sensor fotoeléctrico OMRON E3Z', 'https://industrial.omron.eu/en/products/E3Z-D82-2M'],
 ['Fig. 5', 'Sensor de cor OMRON E3S-DC', 'https://automation.omron.com/en/us/products/family/E3S-DC'],
 ['Fig. 6 e 16', 'Triagem manual de mercadoria', 'https://www.cisco-eagle.com/blog/2023/04/13/targeted-warehouse-automation-manual-pallet-handling/'],
 ['Fig. 7 e 17', 'Triagem automatizada num centro de distribuição', 'https://scaletronicglobal.com/what-is-a-cross-belt-sorter/'],
 ['Fig. 8', 'CLP Siemens SIMATIC S7-1200', 'https://www.siemens.com/global/en/products/automation/systems/industrial/plc/s7-1200.html'],
 ['Fig. 9', 'Cilindro pneumático de duplo efeito (16 mm)', 'https://www.festo.com/ (família DSBC)'],
 ['Fig. 10', 'Electroválvula SMC SY7120 (5/2 vias, 24 V DC)', 'https://ph.rs-online.com/web/p/pneumatic-solenoid-valves/8852313'],
 ['Fig. 11', 'Fonte de alimentação DR-45-24 (24 V DC / 2 A)', 'https://amazon.com/Industrial-DR-45-24-Single-Output-Supply/dp/B0CWD5R4FV'],
 ['Fig. 12', 'Disjuntor bipolar Schneider Acti9 iC60N', 'https://www.se.com/uk/en/product/A9F44263/acti9-ic60n-2p-63a-c-miniature-circuit-breaker'],
 ['Fig. 13', 'Contactor Schneider TeSys LC1D', 'https://www.se.com/ (gama TeSys)'],
 ['Fig. 14', 'Relé térmico Schneider LRE05 (0,63–1 A)', 'https://www.components247.com/product/schneider-lre05-thermal-overload-relay/'],
 ['Fig. 15', 'Caixa de comando marcha/paragem/emergência', 'https://www.se.com/ (gama Harmony XALD/XALK)'],
 ['Fig. 18 e 19', 'Fluxograma e arquitectura do sistema', 'Elaborados pelo autor (2026)'],
]
cap_links = H.add_table(doc, cur2, rows, [1.8, 5.4, 7.8], font_pt=8.0,
            caption='Tabela 12 – Origem das imagens e ligações (links) utilizadas no projecto, para verificação e consulta pelo leitor. Fonte: Elaborado pelo autor (2026).',
            caption_tpl=CAP)
print('tabela 12 ok')

H.collapse_blank_runs(doc)
doc.save('/tmp/stage3.docx')
print('guardado')
