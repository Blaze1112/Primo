# -*- coding: utf-8 -*-
"""
Reconstrói o relatório do projecto (Reginaldo projecto.docx) para que o tema
"Automação industrial aplicada à separação e classificação de produtos em
empresas de logística" fique realmente explicado:

 - secção 3 (Problema) reescrita com 7 problemas reais do processo logístico;
 - secção 4 (Hipóteses) ampliada com hipóteses alternativas e critérios;
 - figuras em falta (que estavam apenas como ligações externas) passam a
   imagens embutidas no ficheiro;
 - novas figuras de contexto (empresa de logística, triagem manual vs.
   automática, fluxo do sistema, arquitectura de comando);
 - fontes/links corrigidos e tabela de referências de consulta;
 - texto novo coerente com a numeração de figuras/tabelas.
"""
import copy, os, re, shutil
from docx import Document
from docx.shared import Cm, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

SRC = "/tmp/original.docx"
DST = "Reginaldo projecto.docx"
MEDIA = "projecto/imagens"

doc = Document(SRC)
rels = doc.part.rels

W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
A = '{http://schemas.openxmlformats.org/drawingml/2006/main}'
R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
WP = '{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}'

paras = doc.paragraphs

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import docx_helpers as H

paras = doc.paragraphs

def set_text(p, text):
    return H.set_text(doc, p, text)

def add_rich(after_par, lead, rest, template_par):
    return H.add_rich(doc, after_par, lead, rest, template_par)

def insert_many(after_p, texts, rpr_from=None, style=None):
    cur = after_p
    for t in texts:
        cur = H.add_plain(doc, cur, t, rpr_from if rpr_from is not None else after_p)
    return cur

def find(prefix):
    for p in doc.paragraphs:
        if p.text.strip().startswith(prefix):
            return p
    raise KeyError(prefix)

# =============================================================== TEXTO NOVO
# ---------- 1. INTRODUÇÃO
set_text(paras[36], "A automação industrial tem contribuído para a melhoria dos processos de produção, armazenamento e distribuição de produtos, permitindo automatizar tarefas repetitivas e melhorar o controlo das operações. Numa empresa de logística, a mercadoria chega em contentores e paletes e tem de ser contada, identificada, separada por destino e novamente agrupada antes de seguir para o cliente. É neste conjunto de operações — recepção, triagem e expedição — que se concentra a maior parte do trabalho manual e, consequentemente, a maior parte dos erros.")
set_text(paras[37], "No sector da logística, a movimentação, separação e classificação de produtos podem ser realizadas de forma automática através da integração de esteiras transportadoras, sensores, controladores e actuadores. A automação destas operações não substitui apenas esforço físico: cria um registo fiável do que passou pelo sistema e liberta os operadores para tarefas de controlo e supervisão.")
set_text(paras[38], "O presente projecto propõe a concepção de um sistema automatizado de separação e classificação de produtos através de uma esteira transportadora, utilizando sensores para identificar características dos produtos (presença, cor e tamanho) e um Controlador Lógico Programável (CLP) para determinar o seu encaminhamento. O sistema é pensado para a zona de triagem de uma empresa de logística, onde a mercadoria tem de ser dividida em três destinos antes de ser expedida.")
set_text(paras[39], "Depois de caracterizar os problemas reais do processo logístico (ver secção 3), o projecto compreenderá a formulação de hipóteses de solução (secção 4), a selecção dos componentes, o dimensionamento mecânico, eléctrico e pneumático, a elaboração dos esquemas eléctricos, a definição da lógica de controlo e a descrição do funcionamento do sistema, incluindo o seu orçamento e as suas limitações.")

# ---------- 2. JUSTIFICATIVA
set_text(paras[49], "A escolha do tema deve-se à necessidade de aplicar a automação industrial num problema concreto das empresas de logística: a triagem manual de mercadoria. Quando a separação é feita à mão, o ritmo é imposto pelo operador, a identificação depende da leitura visual de etiquetas e cores, e o cansaço acumulado ao longo do turno traduz-se directamente em erros de encaminhamento. O resultado são devoluções, reclamações, atrasos de entrega e custos de reprocessamento que a empresa suporta sem os conseguir medir.")
set_text(paras[50], "A integração de sensores, controlador, motor e actuadores permite conceber um sistema capaz de detectar características dos produtos e encaminhá-los automaticamente segundo critérios previamente definidos, com um ritmo constante e repetível: 6 produtos por minuto, 1 produto a cada 10 segundos, independentemente do turno ou do operador.")
set_text(paras[51], "O projecto permitirá aplicar conhecimentos de automação industrial, electricidade, electrónica, sistemas de comando, controlo e programação, e demonstrar que a solução é economicamente justificável: o investimento previsto é de 61.425,00 MT (secção 10), valor que se recupera quando se evita o reprocessamento de mercadoria mal encaminhada e se reduz o número de operadores afectos à triagem.")

# ---------- 2.1 DELIMITAÇÃO
set_text(paras[53], "O projecto será limitado à concepção e dimensionamento de um sistema automatizado de esteira transportadora destinado à classificação e separação de produtos segundo critérios previamente definidos, principalmente cor e tamanho, instalado na zona de triagem de uma empresa de logística. Não serão abordados o transporte de paletes por empilhador, a gestão de stocks nem o software de facturação da empresa, embora se preveja a possibilidade de ligação futura a um sistema de gestão de armazém (WMS). Serão abordados a selecção dos componentes, os cálculos de dimensionamento, o esquema eléctrico, a lógica de controlo, a programação e o funcionamento do sistema.")

# remove a frase repetida sobre "Serão abordados ..." (ficou integrada em 2.1)
_dup = None
for _p in doc.paragraphs:
    if _p.text.strip().startswith('Serão abordados a selecção dos componentes, cálculos'):
        _dup = _p
if _dup is not None:
    _dup._p.getparent().remove(_dup._p)

# ---------- 2.2 RELEVÂNCIA
set_text(paras[56], "O projecto apresenta relevância técnica e académica por demonstrar a aplicação da automação industrial num processo de transporte, identificação, classificação e separação de produtos, mas também relevância prática: a solução pode ser integrada numa linha de triagem real de uma empresa de logística, onde reduz o número de operadores necessários, garante um ritmo constante e cria um registo de contagem por destino.")
set_text(paras[57], "Também permitirá consolidar conhecimentos relacionados com sensores, motores eléctricos, controladores, actuadores, pneumática e sistemas de comando e controlo, e evidenciar a diferença entre automatizar (substituir o gesto humano) e controlar (decidir com base em informação recolhida).")

# ---------- 2.3 VIABILIDADE
set_text(paras[59], "O projecto é tecnicamente viável devido à existência no mercado de componentes adequados para a implementação do sistema, tais como motorredutor, sensores OMRON, CLP Siemens, electroválvulas, cilindros pneumáticos, fonte de alimentação e dispositivos de protecção, todos disponíveis em catálogo e com documentação técnica acessível.")
set_text(paras[60], "A viabilidade económica foi analisada através da selecção de componentes compatíveis com as necessidades do sistema e dos respectivos custos estimados no mercado nacional, apresentados na secção 10: 61.425,00 MT, incluindo mão-de-obra, materiais de consumo, equipamentos, informática e transporte.")

# ---------- 3. PROBLEMA (o ponto central)
set_text(paras[62], "Numa empresa de logística, a triagem de mercadoria é o ponto onde o trabalho humano mais pesa e onde os erros custam mais caro. Quando a classificação e a separação são feitas manualmente, o operador tem de ler a etiqueta, comparar a cor da embalagem, estimar o tamanho da caixa e transportá-la até ao destino correcto — tudo em poucos segundos e repetido centenas de vezes por turno. Desta forma, o processo apresenta um conjunto de problemas que se agravam entre si:")

p62 = paras[62]
problems = [
 ("P1 — Erro humano de encaminhamento: ",
  "a leitura visual repetitiva provoca trocas entre destinos (caixas de cor semelhante, etiquetas pouco contrastadas), com custo de devolução e reprocessamento."),
 ("P2 — Ritmo variável e imprevisível: ",
  "a cadência depende do cansaço do operador, das pausas e das mudanças de turno, o que desorganiza o planeamento das expedições."),
 ("P3 — Custo elevado de mão-de-obra: ",
  "são necessários vários operadores em simultâneo nos picos de trabalho, e a triagem é uma tarefa monótona com elevada rotação de pessoal."),
 ("P4 — Risco de lesão músculo-esquelética: ",
  "levantar e torcer o tronco repetidamente com caixas de 2 kg a 10 kg é a principal causa de absentismo na triagem manual."),
 ("P5 — Ausência de contagem fiável: ",
  "sem registo automático, a empresa não sabe quantas unidades passaram, quantas falharam nem quanto tempo demorou cada destino."),
 ("P6 — Danificação da mercadoria: ",
  "o manuseamento e o empilhamento manual desorganizado provocam quedas, amolgadelas e avarias em produtos frágeis."),
 ("P7 — Falta de rastreabilidade: ",
  "não existe histórico de qual produto seguiu para qual destino, o que impede responder a uma reclamação ou auditar um erro."),
]
template_bullet = paras[79]
cur = p62
for lead, rest in problems:
    cur = add_rich(cur, lead, rest, template_bullet)
set_text(paras[63], "Estes sete problemas são a razão de ser do projecto: não se pretende apenas mover uma correia, pretende-se retirar ao operador a decisão repetitiva (ler, comparar, encaminhar) e devolver-lhe a supervisão. Diante deste cenário, coloca-se a seguinte questão de investigação:")
set_text(paras[64], "Como conceber um sistema automatizado, baseado numa esteira transportadora, em sensores OMRON e num CLP, capaz de identificar a presença, a cor e o tamanho de cada produto e de o encaminhar automaticamente para o destino correcto, reduzindo o erro humano, estabilizando o ritmo de triagem e registando a contagem de mercadoria processada?")

# ---------- 4. HIPÓTESES
p78 = paras[78]
set_text(paras[78], "Para responder ao problema formulado, consideram-se hipóteses de solução, desde as mais simples (apenas uma característica) até à solução integrada que o projecto adopta. A comparação entre elas é o que justifica tecnicamente as escolhas feitas nas secções seguintes:")
hyp = [
 ("H1 — Separação apenas por cor, com um sensor de cor e um actuador.",
  "Resolve a confusão entre embalagens de cores diferentes, mas não distingue embalagens da mesma cor e tamanhos diferentes. Solução parcial."),
 ("H2 — Separação apenas por tamanho, usando dois sensores ópticos a alturas diferentes.",
  "Resolve a triagem de volumes grandes/pequenos, mas não distingue cores. Solução parcial."),
 ("H3 — Separação por cor e por tamanho em simultâneo (solução adoptada).",
  "Cada produto é lido por três sensores e o CLP cruza as duas informações antes de decidir o destino. Resolve os problemas 1, 2 e 5, e reduz os problemas 3, 4, 6 e 7."),
 ("H4 — Triagem por código de barras ou RFID.",
  "Seria mais precisa e permitiria rastreabilidade total, mas exige um leitor industrial e software de gestão, com custo muito superior ao orçamento disponível. Fica como evolução futura (ver secção 8.6)."),
]
cur = p78
for h, d in hyp:
    lead, rest = h.split(' — ', 1)
    cur = add_rich(cur, lead + ' — ', rest + ' ' + d, template_bullet)
# lista de hipóteses antigas (estavam soltas e mal formatadas)
set_text(paras[79], "Hipótese 1: um sensor de presença detectará a chegada do produto à zona de classificação, funcionando como sinal de arranque do ciclo de leitura.")
set_text(paras[80], "Hipótese 2: um sensor de cor identificará as cores previamente definidas (por exemplo, vermelho para o destino A e azul para o destino B).")
set_text(paras[81], "Hipótese 3: a combinação de um segundo sensor óptico com a altura de montagem permitirá distinguir produtos de diferentes tamanhos e, cruzada com a cor, decidir o destino correcto.")
p81 = paras[81]
extra = [
 "Hipótese 4: o encaminhamento por cilindros pneumáticos comandados por electroválvulas será suficientemente rápido para garantir 6 produtos por minuto sem acumulação na correia.",
 "Hipótese 5: a lógica implementada no CLP poderá ser alterada sem modificar a cablagem, permitindo mudar o critério de separação (por cor, por tamanho ou por ambos) apenas com reprogramação.",
 "Hipótese 6: a inclusão de um contador no programa do CLP permitirá obter, no fim de cada turno, o número de unidades processadas por destino — informação que hoje não existe.",
]
cur = insert_many(p81, extra, rpr_from=p81)

# ---------- 5. OBJECTIVOS
set_text(paras[95], "Conceber um sistema automatizado baseado numa esteira transportadora, em sensores OMRON e num CLP, para separar e classificar produtos de acordo com a cor e o tamanho na zona de triagem de uma empresa de logística, reduzindo o erro humano e estabilizando o ritmo de processamento.")
set_text(paras[99], "Seleccionar sensores para detecção de presença, cor e tamanho;")
set_text(paras[100], "Seleccionar o controlador e os actuadores (CLP, electroválvulas e cilindros pneumáticos);")
set_text(paras[103], "Desenvolver a lógica de funcionamento e controlo, incluindo a contagem de produtos por destino;")
p103 = paras[103]
obj_extra = [
 "Justificar tecnicamente a solução escolhida face às hipóteses alternativas;",
 "Simular o sistema em CADe_SIMU e PC_SIMU, validando os esquemas e a lógica Ladder;",
 "Estimar o custo de implementação e o retorno esperado para a empresa de logística.",
]
insert_many(p103, obj_extra, rpr_from=p103)
set_text(paras[97], "Caracterizar o processo de triagem manual e os seus problemas;")
set_text(paras[98], "Projectar o sistema de transporte através de uma esteira;")

# ---------- 6.2 automação aplicada à logística
set_text(paras[120], "A automação aplicada à logística permite movimentar, identificar, classificar e encaminhar produtos de forma organizada. A sua utilização reduz o trabalho manual, minimiza erros e melhora a eficiência das operações, mas o seu efeito mais importante é a transformação de uma decisão humana repetitiva numa decisão programada e auditável. Neste projecto, a automação será aplicada na movimentação e separação automática de produtos de acordo com as características detectadas pelos sensores, e o registo dessa passagem será usado para contagem e controlo.")

print("texto base ok")
H.drop_empty_between(find('Como conceber um sistema automatizado'), find('5. OBJECTIVOS'))
H.drop_empty_between(find('Hipótese 6'), find('5. OBJECTIVOS'))
doc.save('/tmp/stage1.docx')
