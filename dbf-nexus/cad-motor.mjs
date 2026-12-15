/* SPDX-License-Identifier: GPL-3.0-or-later
   [NX-LICENCAS] Decisão G4-1 do Gate 4: este arquivo roda no mesmo worker que o
   LibreDWG (GPLv3) e por isso é distribuído sob a GNU GPL, versão 3 ou
   posterior. Copyright (C) 2026 DBF Sistemas. O texto da licença e o
   código-fonte do LibreDWG estão em /licencas. Este arquivo é servido sem
   minificação: o que o navegador recebe é o próprio código-fonte. */
/* [NX-MIGRA] [NX-CAD] Motor de leitura e desenho DWG/DXF, como módulo ES.
   Origem: DBFLoja js/nexus/tools/conversor-cad-motor.js, commit 962cb295.
   Corpo copiado sem mudança de regra (cores ACI, espessuras, tesselação,
   enquadramento robusto, ordem de pintura, PDF vetorial). Mudança de borda:
   virou módulo (export no lugar de window.NXCAD), para rodar também dentro do
   worker que lê o DWG e nos testes do Node.
   Autoria da migração: DBF Sistemas. Texto original da loja abaixo. */
/* ============================================================================
   DBF NEXUS — MOTOR de leitura/desenho CAD (DWG/DXF)            [FERR-CAD-V2]

   Separado da UI de propósito: a suíte de testes exercita ESTE arquivo, que é
   o mesmo que produção usa. Exposto em window.NXCAD.

   ═══ POR QUE A V2 EXISTE (medido, não suposto) ═══
   A v1 desenhava quase nada. O diagnóstico com os dados REAIS do libredwg-web
   mostrou SEIS defeitos e um dado hostil:
     1. INSERT com escala LIXO (3256 × −1843 num desenho de 14 mil unidades)
        esticava o enquadramento para 3,4 MILHÕES → tudo virava um borrão de
        poucos pixels. Arquivo de CAD real tem entidade absurda: o motor
        precisa ser robusto a isso, não confiar.
     2. DIMENSION (as COTAS — o que mais importa em desenho técnico) traz a
        geometria num BLOCO ANÔNIMO (`name: "*D3"`), nunca era renderizada.
     3. ATTRIB/ATTDEF guardam o texto ANINHADO em `e.text.text` (objeto, não
        string) — saía "[object Object]" ou nada.
     4. HATCH descreve o contorno por ARESTAS (`boundaryPaths[].edges[]` com
        `{type,start,end}`), não por vértices — nenhuma hachura aparecia.
     5. POLYLINE3D é um tipo próprio (não "POLYLINE") — sumia.
     6. Cor/espessura vinham do LAYER (`colorIndex:256` = ByLayer) e nada era
        lido: tudo saía com o mesmo traço fino preto.

   ═══ AS DUAS REGRAS QUE MANTÊM O DESENHO FIEL ═══
   a) ENQUADRAMENTO ROBUSTO: o quadro sai do miolo do desenho (percentis dos
      vértices). Só quando há outlier severo o percentil entra em ação — e a
      página DIZ quantas entidades ficaram fora. Um ponto absurdo não pode
      mais esmagar o desenho, e nada é descartado em silêncio.
   b) ORDEM DE PINTURA: preenchimentos → traços → textos. Sem isso uma hachura
      cobre a cota que ela deveria acompanhar.
   ============================================================================ */

  /* A1 e A0 existem porque desenho industrial grande em A3 deixa a cota abaixo
     de 1 pt: num arquivo real de 197 m de largura, 422 dos 572 textos caíam no
     piso de tamanho em A3. Em A0 a mesma cota fica ~4× maior. */
  var PAGINAS = {
    a4r: { w: 595,  h: 842 },  a4p: { w: 842,  h: 595 },
    a3r: { w: 842,  h: 1191 }, a3p: { w: 1191, h: 842 },
    a2r: { w: 1191, h: 1684 }, a2p: { w: 1684, h: 1191 },
    a1r: { w: 1684, h: 2384 }, a1p: { w: 2384, h: 1684 },
    a0r: { w: 2384, h: 3370 }, a0p: { w: 3370, h: 2384 }
  };

  /* Entidades que NÃO viram geometria — declarado, nunca silencioso. */
  var IGNORADAS = {
    XLINE: 'linha infinita (construção)',
    RAY: 'semirreta infinita (construção)',
    VIEWPORT: 'janela de layout',
    WIPEOUT: 'máscara de imagem',
    IMAGE: 'imagem externa',
    '3DSOLID': 'sólido 3D (precisa do kernel ACIS)',
    ACAD_TABLE: 'tabela do AutoCAD',
    TOLERANCE: 'quadro de tolerância',
    OLE2FRAME: 'objeto OLE'
  };

  function ehNum(v) { return typeof v === 'number' && isFinite(v); }
  function num(v, alt) { return ehNum(v) ? v : alt; }

  /* ─────────── cor: índice do AutoCAD (ACI) → RGB ─────────── */
  var ACI_BASE = {
    0: [0, 0, 0], 1: [255, 0, 0], 2: [255, 255, 0], 3: [0, 255, 0],
    4: [0, 255, 255], 5: [0, 0, 255], 6: [255, 0, 255], 7: [255, 255, 255],
    8: [128, 128, 128], 9: [192, 192, 192],
    250: [51, 51, 51], 251: [91, 91, 91], 252: [132, 132, 132],
    253: [173, 173, 173], 254: [214, 214, 214], 255: [255, 255, 255]
  };
  /* 10..249: 24 matizes × 10 variações (padrão do AutoCAD). */
  var ACI_SV = [[1, 1], [.5, 1], [1, .75], [.5, .75], [1, .55], [.5, .55], [1, .40], [.5, .40], [1, .28], [.5, .28]];
  function hsvRgb(h, s, v) {
    var c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c, r, g, b;
    if (h < 60)       { r = c; g = x; b = 0; }
    else if (h < 120) { r = x; g = c; b = 0; }
    else if (h < 180) { r = 0; g = c; b = x; }
    else if (h < 240) { r = 0; g = x; b = c; }
    else if (h < 300) { r = x; g = 0; b = c; }
    else              { r = c; g = 0; b = x; }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }
  function aciRgb(i) {
    i = Math.round(i);
    if (ACI_BASE[i]) { return ACI_BASE[i]; }
    if (i < 10 || i > 249) { return [0, 0, 0]; }
    var fam = Math.floor((i - 10) / 10), varia = (i - 10) % 10;
    var sv = ACI_SV[varia] || [1, 1];
    return hsvRgb((fam * 15) % 360, sv[0], sv[1]);
  }
  /* Lineweight do CAD (centésimos de mm) → mm. −1 ByLayer, −2 ByBlock, −3 default. */
  function lwMm(lw) {
    if (!ehNum(lw) || lw < 0) { return 0.25; }
    return Math.max(0.05, Math.min(2.11, lw / 100));
  }

  /* ─────────── tesselação ─────────── */
  function arcoPts(cx, cy, r, a0, a1, fechado) {
    var pts = [];
    if (!ehNum(cx) || !ehNum(cy) || !ehNum(r) || r <= 0) { return pts; }
    if (fechado) { a0 = 0; a1 = Math.PI * 2; }
    while (a1 <= a0) { a1 += Math.PI * 2; }
    var n = Math.max(10, Math.min(240, Math.ceil(72 * (a1 - a0) / (Math.PI * 2))));
    for (var i = 0; i <= n; i++) {
      var a = a0 + (a1 - a0) * i / n;
      pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
    }
    return pts;
  }

  function elipsePts(cx, cy, mx, my, ratio, a0, a1) {
    var pts = [];
    var rMaior = Math.sqrt(mx * mx + my * my);
    if (!ehNum(rMaior) || rMaior <= 0) { return pts; }
    var rMenor = rMaior * num(ratio, 1);
    var rot = Math.atan2(my, mx);
    a0 = num(a0, 0);
    a1 = num(a1, a0 + Math.PI * 2);
    if (a1 <= a0) { a1 = a0 + Math.PI * 2; }
    var n = Math.max(24, Math.min(240, Math.ceil(72 * (a1 - a0) / (Math.PI * 2))));
    for (var i = 0; i <= n; i++) {
      var t = a0 + (a1 - a0) * i / n;
      var ex = rMaior * Math.cos(t), ey = rMenor * Math.sin(t);
      pts.push({ x: cx + ex * Math.cos(rot) - ey * Math.sin(rot),
                 y: cy + ex * Math.sin(rot) + ey * Math.cos(rot) });
    }
    return pts;
  }

  /* bulge = tan(θ/4): arco entre dois vértices (padrão DWG/DXF) */
  function poliComBulge(verts, fechada) {
    var out = [];
    if (!verts || verts.length < 2) { return verts ? verts.slice() : []; }
    var n = verts.length, total = fechada ? n : n - 1;
    out.push({ x: verts[0].x, y: verts[0].y });
    for (var i = 0; i < total; i++) {
      var a = verts[i], b = verts[(i + 1) % n];
      var bulge = num(a.bulge, 0);
      if (!bulge) { out.push({ x: b.x, y: b.y }); continue; }
      var th = 4 * Math.atan(bulge);
      var dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy);
      if (d < 1e-12) { continue; }
      var r = d / (2 * Math.sin(Math.abs(th) / 2));
      var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      var h = Math.sqrt(Math.max(0, r * r - d * d / 4));
      var sgn = bulge > 0 ? 1 : -1;
      var cx = mx - sgn * h * dy / d, cy = my + sgn * h * dx / d;
      var a0 = Math.atan2(a.y - cy, a.x - cx), a1 = Math.atan2(b.y - cy, b.x - cx);
      if (bulge > 0 && a1 <= a0) { a1 += 2 * Math.PI; }
      if (bulge < 0 && a1 >= a0) { a1 -= 2 * Math.PI; }
      var seg = Math.max(6, Math.min(96, Math.ceil(28 * Math.abs(th) / Math.PI)));
      for (var k = 1; k <= seg; k++) {
        var t = a0 + (a1 - a0) * k / seg;
        out.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) });
      }
    }
    if (fechada) { out.push({ x: verts[0].x, y: verts[0].y }); }
    return out;
  }

  /* B-spline por De Boor — SPLINE ligada por pontos de controle sai angulosa;
     com os nós (knots) a curva sai como o CAD desenhou. */
  function splinePts(ctrl, knots, grau) {
    if (!ctrl || ctrl.length < 2) { return ctrl ? ctrl.slice() : []; }
    grau = Math.max(1, Math.min(num(grau, 3), ctrl.length - 1));
    if (!knots || knots.length !== ctrl.length + grau + 1) {
      /* sem nós confiáveis: uniforme (aproximação honesta, melhor que reta) */
      knots = [];
      for (var i = 0; i < ctrl.length + grau + 1; i++) {
        knots.push(i <= grau ? 0 : (i >= ctrl.length ? ctrl.length - grau : i - grau));
      }
    }
    var t0 = knots[grau], t1 = knots[ctrl.length];
    if (!(t1 > t0)) { return ctrl.slice(); }
    var passos = Math.max(24, Math.min(240, ctrl.length * 12));
    var out = [];
    for (var s = 0; s <= passos; s++) {
      var t = t0 + (t1 - t0) * s / passos;
      /* acha o intervalo k */
      var k = grau;
      while (k < ctrl.length - 1 && t >= knots[k + 1]) { k++; }
      var d = [];
      for (var j = 0; j <= grau; j++) {
        var idx = Math.max(0, Math.min(ctrl.length - 1, k - grau + j));
        d.push({ x: ctrl[idx].x, y: ctrl[idx].y });
      }
      for (var r = 1; r <= grau; r++) {
        for (var j2 = grau; j2 >= r; j2--) {
          var i2 = k - grau + j2;
          var den = knots[i2 + grau - r + 1] - knots[i2];
          var al = den > 1e-12 ? (t - knots[i2]) / den : 0;
          d[j2] = { x: (1 - al) * d[j2 - 1].x + al * d[j2].x,
                    y: (1 - al) * d[j2 - 1].y + al * d[j2].y };
        }
      }
      out.push(d[grau]);
    }
    return out;
  }

  function transf(pts, tr) {
    if (!tr) { return pts; }
    var cos = Math.cos(tr.rot || 0), sen = Math.sin(tr.rot || 0);
    var sx = num(tr.sx, 1), sy = num(tr.sy, 1), out = [];
    for (var i = 0; i < pts.length; i++) {
      var x = pts[i].x * sx, y = pts[i].y * sy;
      out.push({ x: tr.x + x * cos - y * sen, y: tr.y + x * sen + y * cos });
    }
    return out;
  }

  /* ══════════════════ normalização de entidade ══════════════════ */

  /** ctx = {blocos, layers, saida, pilha:[nomes de bloco], corPai} */
  function normEnt(e, ctx, tr, prof) {
    if (!e || prof > 8) { return; }
    var tipo = String(e.type || e.subclassMarker || '').toUpperCase();
    if (tipo === 'DIMENSION' || /DIMENSION$/.test(tipo)) { tipo = 'DIMENSION'; }

    if (IGNORADAS[tipo]) {
      ctx.saida.ignorados[tipo] = (ctx.saida.ignorados[tipo] || 0) + 1;
      return;
    }
    if (e.isVisible === false) { return; }

    /* layer: apagado/congelado não desenha (é o que o CAD faz) */
    var lay = ctx.layers[String(e.layer || '')] || null;
    if (lay && (lay.off || lay.frozen)) { return; }

    /* cor: 256=ByLayer · 0=ByBlock (herda do INSERT) · resto=ACI */
    var ci = num(e.colorIndex, 256);
    var cor;
    if (ci === 0)        { cor = tr && tr.cor ? tr.cor : (lay ? aciRgb(lay.colorIndex) : [0, 0, 0]); }
    else if (ci === 256) { cor = lay ? aciRgb(lay.colorIndex) : [0, 0, 0]; }
    else                 { cor = aciRgb(ci); }
    var lw = ehNum(e.lineweight) && e.lineweight >= 0 ? lwMm(e.lineweight)
           : (lay ? lwMm(lay.lineweight) : 0.25);

    function traco(pts) {
      if (pts && pts.length >= 2) { ctx.saida.polis.push({ pts: transf(pts, tr), cor: cor, lw: lw }); }
    }
    function fill(pts) {
      if (pts && pts.length >= 3) { ctx.saida.fills.push({ pts: transf(pts, tr), cor: cor }); }
    }
    /* texto pode vir direto (TEXT) ou aninhado (ATTRIB/ATTDEF: e.text.*) */
    function addTexto(o, valor) {
      if (!o) { return; }
      var pos = o.startPoint || o.insertionPoint || o.position || o.textPoint;
      var txt = String(valor === undefined ? (o.text || '') : valor);
      txt = txt.replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '').replace(/\\P/g, ' ');
      if (!pos || !ehNum(pos.x) || txt === '') { return; }
      var alt = num(o.textHeight, num(o.height, num(o.nominalTextHeight, 2.5)));
      var p = transf([{ x: pos.x, y: pos.y }], tr)[0];
      var rot = num(o.rotation, 0);
      if (Math.abs(rot) > 7) { rot = rot * Math.PI / 180; }
      ctx.saida.textos.push({
        x: p.x, y: p.y, h: alt * Math.abs(tr ? num(tr.sy, 1) : 1),
        rot: rot + (tr ? (tr.rot || 0) : 0), texto: txt, cor: cor,
        halign: num(o.halign, 0), valign: num(o.valign, 0)
      });
    }

    var i, pts;
    switch (tipo) {
      case 'LINE':
        /* [NX-CAD-DXF] o dxf-parser 1.1.2 entrega a LINE como vertices[0..1], não
           como startPoint/endPoint (formato do LibreDWG). Sem isto, toda linha de
           um DXF sumia do desenho. Achado na migração, com DXF gerado no teste. */
        var lv = e.vertices || [];
        var p1 = e.startPoint || e.start || lv[0], p2 = e.endPoint || e.end || lv[1];
        if (p1 && p2 && ehNum(p1.x) && ehNum(p2.x)) {
          traco([{ x: p1.x, y: p1.y }, { x: p2.x, y: p2.y }]);
        }
        break;

      case 'LWPOLYLINE':
      case 'POLYLINE':
      case 'POLYLINE2D':
      case 'POLYLINE3D':
      case 'POLYLINE_2D':
      case 'POLYLINE_3D':
        var vs = e.vertices || e.points || [], vv = [];
        for (i = 0; i < vs.length; i++) {
          if (ehNum(vs[i].x) && ehNum(vs[i].y)) {
            vv.push({ x: vs[i].x, y: vs[i].y, bulge: vs[i].bulge });
          }
        }
        var fechada = !!(e.shape || e.closed || ((num(e.flag, 0) | num(e.flags, 0)) & 1));
        traco(poliComBulge(vv, fechada));
        break;

      case 'CIRCLE':
        if (e.center) { traco(arcoPts(e.center.x, e.center.y, num(e.radius, e.r), 0, 0, true)); }
        break;

      case 'ARC':
        if (e.center) {
          var sa = num(e.startAngle, 0), ea = num(e.endAngle, Math.PI * 2);
          if (Math.abs(sa) > 7 || Math.abs(ea) > 7) { sa = sa * Math.PI / 180; ea = ea * Math.PI / 180; }
          traco(arcoPts(e.center.x, e.center.y, num(e.radius, e.r), sa, ea, false));
        }
        break;

      case 'ELLIPSE':
        var c = e.center || e.position, mj = e.majorAxisEndPoint || e.majorAxis;
        if (c && mj) {
          traco(elipsePts(c.x, c.y, mj.x, mj.y,
            num(e.axisRatio, num(e.ratio, num(e.minorToMajorRatio, 1))),
            e.startAngle, e.endAngle));
        }
        break;

      case 'SPLINE':
        var cp = [], fonte = (e.controlPoints && e.controlPoints.length) ? e.controlPoints : (e.fitPoints || []);
        for (i = 0; i < fonte.length; i++) {
          if (ehNum(fonte[i].x)) { cp.push({ x: fonte[i].x, y: fonte[i].y }); }
        }
        if (e.controlPoints && e.controlPoints.length) {
          traco(splinePts(cp, e.knots || e.knotValues, num(e.degree, 3)));
        } else {
          traco(cp);   /* só pontos de passagem: liga (aproximação declarada) */
        }
        break;

      case 'SOLID':
      case '3DFACE':
      case 'TRACE':
        pts = [];
        /* [NX-CAD-DXF] no dxf-parser os cantos vêm em points[] (SOLID/TRACE) ou
           vertices[] (3DFACE), na mesma ordem 1,2,3,4 dos corner1..4. */
        var cv = e.points || e.vertices || [];
        var cantos = [e.corner1 || e.point1 || cv[0], e.corner2 || e.point2 || cv[1], e.corner3 || e.point3 || cv[2], e.corner4 || e.point4 || cv[3]];
        for (i = 0; i < cantos.length; i++) {
          if (cantos[i] && ehNum(cantos[i].x)) { pts.push({ x: cantos[i].x, y: cantos[i].y }); }
        }
        /* SOLID do CAD tem ordem 1,2,4,3 (bowtie se ligar 1-2-3-4)
           [NX-CAD-3DFACE] o 3DFACE não: os cantos vêm em sequência. Trocar
           também nele desenhava um quadrilátero cruzado. Achado na migração. */
        if (pts.length === 4 && tipo !== '3DFACE') { var t3 = pts[2]; pts[2] = pts[3]; pts[3] = t3; }
        if (pts.length >= 3) {
          fill(pts.slice());
          pts.push(pts[0]);
          traco(pts);
        }
        break;

      case 'POINT':
        var pp = e.position || e.point;
        if (pp && ehNum(pp.x)) {
          /* cruzeta pequena e proporcional — ponto solto não deve virar borrão */
          ctx.saida.pontos.push({ x: pp.x, y: pp.y, cor: cor });
        }
        break;

      case 'TEXT':
        addTexto(e, e.text);
        break;

      case 'MTEXT':
        addTexto(e, e.text || e.contents);
        break;

      case 'ATTRIB':
      case 'ATTDEF':
        /* 🔴 o texto vem ANINHADO: e.text é OBJETO com .text/.startPoint */
        if (e.text && typeof e.text === 'object') { addTexto(e.text, e.text.text); }
        else { addTexto(e, e.text); }
        break;

      case 'MLINE':
        var mv = e.vertices || [];
        pts = [];
        for (i = 0; i < mv.length; i++) {
          var mp = mv[i].vertex || mv[i];
          if (mp && ehNum(mp.x)) { pts.push({ x: mp.x, y: mp.y }); }
        }
        traco(pts);
        break;

      case 'LEADER':
        var lv = e.vertices || e.points || [];
        pts = [];
        for (i = 0; i < lv.length; i++) { if (ehNum(lv[i].x)) { pts.push({ x: lv[i].x, y: lv[i].y }); } }
        traco(pts);
        break;

      case 'MULTILEADER':
        var ml = e.contextData || e.context || {};
        var lin = (ml.leaderLines || ml.leaders || []);
        for (i = 0; i < lin.length; i++) {
          var lpts = lin[i].points || lin[i].vertices || [];
          pts = [];
          for (var k3 = 0; k3 < lpts.length; k3++) { if (ehNum(lpts[k3].x)) { pts.push({ x: lpts[k3].x, y: lpts[k3].y }); } }
          traco(pts);
        }
        if (ml.text || ml.textLabel) { addTexto(ml, ml.text || ml.textLabel); }
        break;

      case 'HATCH':
        /* 🔴 contorno vem por ARESTAS: edges[{type,start,end}] (1=linha,
           2=arco, 3=elipse, 4=spline) — não por vértices */
        var lacos = e.boundaryPaths || e.boundaryLoops || e.boundaries || [];
        for (i = 0; i < lacos.length; i++) {
          var laco = lacos[i] || {};
          var arestas = laco.edges || [];
          var caminho = [];
          if (arestas.length) {
            for (var a2 = 0; a2 < arestas.length; a2++) {
              /* 🔴 `|| {}` obrigatório: o array de arestas que vem do WASM pode
                 ter buraco (item undefined), e `ed.type` num undefined lançava
                 TypeError que derrubava a conversão INTEIRA — era a causa do
                 "desenho sai desconfigurado" num arquivo real com 34 hachuras
                 dentro de blocos (medido 12/08/2026). */
              var ed = arestas[a2] || {}, t2 = num(ed.type, 1);
              if (t2 === 1 && ed.start && ehNum(ed.start.x)) {
                if (!caminho.length) { caminho.push({ x: ed.start.x, y: ed.start.y }); }
                if (ed.end && ehNum(ed.end.x)) { caminho.push({ x: ed.end.x, y: ed.end.y }); }
              } else if (t2 === 2 && ed.center && ehNum(ed.center.x)) {
                var sa2 = num(ed.startAngle, 0), ea2 = num(ed.endAngle, 360);
                if (Math.abs(sa2) > 7 || Math.abs(ea2) > 7) { sa2 = sa2 * Math.PI / 180; ea2 = ea2 * Math.PI / 180; }
                var arc = arcoPts(ed.center.x, ed.center.y, num(ed.radius, 0), sa2, ea2, false);
                for (var a3 = 0; a3 < arc.length; a3++) { caminho.push(arc[a3]); }
              } else if (t2 === 3 && ed.center && ed.majorAxisEndPoint) {
                var el = elipsePts(ed.center.x, ed.center.y, ed.majorAxisEndPoint.x, ed.majorAxisEndPoint.y,
                                   num(ed.axisRatio, 1), ed.startAngle, ed.endAngle);
                for (var a4 = 0; a4 < el.length; a4++) { caminho.push(el[a4]); }
              } else if (ed.controlPoints) {
                var cps = [];
                for (var a5 = 0; a5 < ed.controlPoints.length; a5++) {
                  if (ehNum(ed.controlPoints[a5].x)) { cps.push({ x: ed.controlPoints[a5].x, y: ed.controlPoints[a5].y }); }
                }
                var sp = splinePts(cps, ed.knots, num(ed.degree, 3));
                for (var a6 = 0; a6 < sp.length; a6++) { caminho.push(sp[a6]); }
              }
            }
          } else {
            var vtx = laco.vertices || laco.points || [];
            for (var a7 = 0; a7 < vtx.length; a7++) {
              if (ehNum(vtx[a7].x)) { caminho.push({ x: vtx[a7].x, y: vtx[a7].y }); }
            }
          }
          if (caminho.length >= 2) {
            if (num(e.solidFill, 0) === 1) { fill(caminho.slice()); }
            caminho.push(caminho[0]);
            traco(caminho);
          }
        }
        break;

      case 'DIMENSION':
        /* 🔴 a COTA (linha, setas, texto) mora num BLOCO ANÔNIMO (*D3, *D4…)
           com coordenadas ABSOLUTAS — é só desenhar o bloco. */
        var bd = e.name && ctx.blocos[e.name] ? ctx.blocos[e.name] : null;
        if (bd) { desenhaBloco(bd, e.name, ctx, tr, prof, cor); }
        else {
          /* sem o bloco: pelo menos o texto da medida, para não perder a cota */
          if (e.textPoint && ehNum(e.textPoint.x)) {
            var med = e.text && String(e.text) !== '' ? String(e.text)
                    : (ehNum(e.measurement) ? String(Math.round(e.measurement * 100) / 100) : '');
            if (med) {
              addTexto({ startPoint: e.textPoint, textHeight: 2.5, rotation: num(e.textRotation, 0) }, med);
            }
          }
          ctx.saida.avisos.dimSemBloco = (ctx.saida.avisos.dimSemBloco || 0) + 1;
        }
        break;

      case 'INSERT':
        var nome = e.name || e.blockName;
        var bloco = nome && ctx.blocos[nome] ? ctx.blocos[nome] : null;
        var ip = e.insertionPoint || e.position || { x: 0, y: 0 };
        if (!bloco || !ip || !ehNum(ip.x)) { break; }
        var sx = num(e.xScale, num(e.scaleX, 1)), sy = num(e.yScale, num(e.scaleY, 1));
        /* 🔴 GUARDA DE SANIDADE: o arquivo real trouxe INSERT com escala
           3256 × −1843 (lixo) que esticava o quadro para 3,4 MILHÕES de
           unidades. Escala fora de faixa plausível = entidade descartada,
           contada e reportada — nunca aceita em silêncio. */
        if (!(Math.abs(sx) > 1e-6 && Math.abs(sx) < 1000 && Math.abs(sy) > 1e-6 && Math.abs(sy) < 1000)) {
          ctx.saida.avisos.insertEscalaAbsurda = (ctx.saida.avisos.insertEscalaAbsurda || 0) + 1;
          break;
        }
        var rotI = num(e.rotation, 0);
        if (Math.abs(rotI) > 7) { rotI = rotI * Math.PI / 180; }
        var trF = { x: ip.x, y: ip.y, sx: sx, sy: sy, rot: rotI, cor: cor };
        if (tr) {
          var pr = transf([{ x: trF.x, y: trF.y }], tr)[0];
          trF = { x: pr.x, y: pr.y, sx: trF.sx * num(tr.sx, 1), sy: trF.sy * num(tr.sy, 1),
                  rot: trF.rot + (tr.rot || 0), cor: cor };
        }
        /* base do bloco: o CAD insere o ponto-base sobre o insertionPoint */
        var base = bloco.base || { x: 0, y: 0 };
        if (ehNum(base.x) && (base.x !== 0 || base.y !== 0)) {
          var cosR = Math.cos(trF.rot), senR = Math.sin(trF.rot);
          var bx = base.x * trF.sx, by = base.y * trF.sy;
          trF = { x: trF.x - (bx * cosR - by * senR), y: trF.y - (bx * senR + by * cosR),
                  sx: trF.sx, sy: trF.sy, rot: trF.rot, cor: trF.cor };
        }
        desenhaBloco(bloco, nome, ctx, trF, prof, cor);
        /* atributos preenchidos vêm PENDURADOS no INSERT */
        var ats = e.attribs || e.attributes || [];
        for (i = 0; i < ats.length; i++) { normEnt(ats[i], ctx, null, prof + 1); }
        break;

      default:
        if (tipo) { ctx.saida.ignorados[tipo] = (ctx.saida.ignorados[tipo] || 0) + 1; }
    }
  }

  /* recursão com detecção de ciclo (bloco que se referencia travaria o motor).
     Laço manual em vez de Array.indexOf: o motor roda na suíte cscript (ES3),
     que não tem os métodos de ES5 — e navegador antigo também agradece. */
  function naPilha(pilha, nome) {
    for (var i = 0; i < pilha.length; i++) { if (pilha[i] === nome) { return true; } }
    return false;
  }
  function desenhaBloco(bloco, nome, ctx, tr, prof, corHerdada) {
    if (naPilha(ctx.pilha, nome)) {
      ctx.saida.avisos.blocoCiclico = (ctx.saida.avisos.blocoCiclico || 0) + 1;
      return;
    }
    ctx.pilha.push(nome);
    var ents = bloco.entidades || [];
    for (var i = 0; i < ents.length; i++) {
      if (!ents[i]) { continue; }
      normEnt(ents[i], ctx, tr ? { x: tr.x, y: tr.y, sx: tr.sx, sy: tr.sy, rot: tr.rot, cor: corHerdada } : null, prof + 1);
    }
    ctx.pilha.pop();
  }

  function modeloVazio() {
    return { fills: [], polis: [], textos: [], pontos: [], n: 0, ignorados: {}, avisos: {} };
  }

  function ctxNovo(blocos, layers, saida) {
    return { blocos: blocos || {}, layers: layers || {}, saida: saida, pilha: [] };
  }

  /* ── libredwg-web (DwgDatabase) ── */
  function normalizaDwgDb(db) {
    var saida = modeloVazio();
    var blocos = {}, layers = {};
    var br = db && db.tables && db.tables.BLOCK_RECORD;
    var es = br && br.entries ? br.entries : [];
    if (Object.prototype.toString.call(es) === '[object Array]') {
      for (var i = 0; i < es.length; i++) {
        var b = es[i];
        if (!b || !b.name) { continue; }
        blocos[b.name] = { base: b.basePoint || b.position || { x: 0, y: 0 }, entidades: b.entities || [] };
      }
    } else if (es) {
      for (var nb in es) {
        if (!Object.prototype.hasOwnProperty.call(es, nb)) { continue; }
        blocos[nb] = { base: es[nb].basePoint || es[nb].position || { x: 0, y: 0 }, entidades: es[nb].entities || [] };
      }
    }
    var lt = db && db.tables && db.tables.LAYER;
    var le = lt && lt.entries ? lt.entries : [];
    if (Object.prototype.toString.call(le) === '[object Array]') {
      for (var j = 0; j < le.length; j++) {
        if (le[j] && le[j].name) { layers[le[j].name] = le[j]; }
      }
    } else if (le) {
      for (var nl in le) {
        if (Object.prototype.hasOwnProperty.call(le, nl)) { layers[nl] = le[nl]; }
      }
    }
    var ctx = ctxNovo(blocos, layers, saida);
    var ents = (db && db.entities) || [];
    for (var k = 0; k < ents.length; k++) {
      if (!ents[k]) { continue; }
      normEntSeguro(ents[k], ctx);
    }
    saida.n = ents.length;
    return saida;
  }

  /**
   * 🔴 UMA entidade defeituosa não pode custar o desenho inteiro.
   *
   * Antes, qualquer exceção dentro de normEnt subia até o chamador e a
   * normalização parava no meio: num arquivo real de 9.673 entidades, uma única
   * hachura com aresta corrompida fazia sair uma prancha quase vazia — o
   * "desconfigurado" que o usuário via. Agora a falha é contada, aparece nos
   * avisos e o resto do desenho continua. Melhor 9.672 entidades e um aviso do
   * que zero entidades e uma tela em branco.
   *
   * A pilha de blocos é restaurada: se a exceção veio de dentro de um bloco, o
   * `pop()` do desenhaBloco não rodou, e sem isso o nome ficaria preso na pilha
   * e todos os INSERTs seguintes desse bloco seriam tratados como ciclo.
   */
  function normEntSeguro(ent, ctx) {
    var profPilha = ctx.pilha.length;
    try {
      normEnt(ent, ctx, null, 0);
    } catch (e) {
      ctx.saida.avisos.entidadeComFalha = (ctx.saida.avisos.entidadeComFalha || 0) + 1;
      if (!ctx.saida.avisos.primeiraFalha) {
        /* [NX-CAD-ROBUSTEZ] ler o tipo da entidade quebrada pode lançar de novo
           (é o mesmo dado corrompido) e derrubar a leitura inteira. Achado na
           migração: a suíte da loja rodava no cscript, que não cria o getter que
           lança, e por isso o T47 nunca tinha sido exercido de verdade. */
        var rotuloFalha = '?';
        try { rotuloFalha = String((ent && (ent.entity || ent.type)) || '?'); } catch (e2) { rotuloFalha = '?'; }
        ctx.saida.avisos.primeiraFalha = rotuloFalha + ': ' + ((e && e.message) || e);
      }
      while (ctx.pilha.length > profPilha) { ctx.pilha.pop(); }
    }
  }

  /* ── dxf-parser ── */
  function normalizaDxf(dxf) {
    var saida = modeloVazio();
    var blocos = {}, layers = {};
    var bl = (dxf && dxf.blocks) || {};
    for (var nome in bl) {
      if (!Object.prototype.hasOwnProperty.call(bl, nome)) { continue; }
      blocos[nome] = { base: bl[nome].position || { x: 0, y: 0 }, entidades: bl[nome].entities || [] };
    }
    var tl = dxf && dxf.tables && dxf.tables.layer && dxf.tables.layer.layers;
    if (tl) {
      for (var nl in tl) {
        if (!Object.prototype.hasOwnProperty.call(tl, nl)) { continue; }
        var L = tl[nl];
        layers[nl] = { name: nl, colorIndex: num(L.colorIndex, num(L.color, 7)),
                       off: L.visible === false, frozen: !!L.frozen, lineweight: num(L.lineWeight, -1) };
      }
    }
    var ctx = ctxNovo(blocos, layers, saida);
    var ents = (dxf && dxf.entities) || [];
    /* mesma protecao do caminho DWG: DXF tambem pode trazer entidade quebrada */
    for (var i = 0; i < ents.length; i++) {
      if (!ents[i]) { continue; }
      normEntSeguro(ents[i], ctx);
    }
    saida.n = ents.length;
    return saida;
  }

  /* ══════════════════ enquadramento ══════════════════ */

  function todosPontos(modelo) {
    var pts = [], i, j, g;
    for (i = 0; i < modelo.polis.length; i++) {
      g = modelo.polis[i].pts;
      for (j = 0; j < g.length; j++) { pts.push(g[j]); }
    }
    for (i = 0; i < modelo.fills.length; i++) {
      g = modelo.fills[i].pts;
      for (j = 0; j < g.length; j++) { pts.push(g[j]); }
    }
    for (i = 0; i < (modelo.pontos || []).length; i++) { pts.push(modelo.pontos[i]); }
    for (i = 0; i < modelo.textos.length; i++) { pts.push({ x: modelo.textos[i].x, y: modelo.textos[i].y }); }
    return pts;
  }

  function caixa(pts) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (!ehNum(p.x) || !ehNum(p.y)) { continue; }
      if (p.x < minX) { minX = p.x; } if (p.x > maxX) { maxX = p.x; }
      if (p.y < minY) { minY = p.y; } if (p.y > maxY) { maxY = p.y; }
    }
    if (minX > maxX) { return null; }
    return { minX: minX, minY: minY, maxX: maxX, maxY: maxY,
             w: Math.max(maxX - minX, 1e-9), h: Math.max(maxY - minY, 1e-9) };
  }

  /** Compatibilidade: bbox simples (todos os pontos). */
  function bboxDe(modelo) { return caixa(todosPontos(modelo)); }

  function percentil(ord, p) {
    if (!ord.length) { return 0; }
    var i = Math.min(ord.length - 1, Math.max(0, Math.round((ord.length - 1) * p)));
    return ord[i];
  }

  /**
   * Enquadramento ROBUSTO — por ENTIDADE, não por ponto.
   *
   * 🔴 A 1ª versão media percentis sobre a NUVEM DE PONTOS e errava feio: uma
   * polilinha tesselada em 240 pontos pesa 240× mais que uma linha de 2 pontos,
   * e 126 pontos concentrados num canto fizeram o percentil eleger justamente
   * aquele canto — recortando o desenho inteiro (medido: 84 elementos fora).
   * Agora cada entidade conta UMA vez: acha-se o centro típico (mediana) e a
   * dispersão típica; só é descartado quem está absurdamente longe E é minoria
   * (≤10%). Desenho legitimamente espalhado NÃO é recortado.
   */
  function bboxRobusto(modelo) {
    var itens = [], i;
    function junta(g) { var c = caixa(g); if (c) { itens.push(c); } }
    for (i = 0; i < modelo.polis.length; i++) { junta(modelo.polis[i].pts); }
    for (i = 0; i < modelo.fills.length; i++) { junta(modelo.fills[i].pts); }
    for (i = 0; i < (modelo.pontos || []).length; i++) { junta([modelo.pontos[i]]); }
    for (i = 0; i < modelo.textos.length; i++) { junta([{ x: modelo.textos[i].x, y: modelo.textos[i].y }]); }

    var total = caixa(todosPontos(modelo));
    if (!total || itens.length < 6) { return { bb: total, fora: 0, usouPercentil: false }; }

    /* centro típico = mediana dos centros (imune a outlier, ao contrário da média) */
    var cxs = [], cys = [];
    for (i = 0; i < itens.length; i++) {
      cxs.push((itens[i].minX + itens[i].maxX) / 2);
      cys.push((itens[i].minY + itens[i].maxY) / 2);
    }
    var ordX = cxs.slice().sort(function (a, b) { return a - b; });
    var ordY = cys.slice().sort(function (a, b) { return a - b; });
    var medX = percentil(ordX, 0.5), medY = percentil(ordY, 0.5);

    var dists = [];
    for (i = 0; i < itens.length; i++) {
      dists.push(Math.max(Math.abs(cxs[i] - medX), Math.abs(cys[i] - medY)));
    }
    var ordD = dists.slice().sort(function (a, b) { return a - b; });
    var d50 = percentil(ordD, 0.5), d90 = percentil(ordD, 0.90);
    /* limite generoso: 3× o percentil 90 (ou 10× a mediana). Quem passa disso
       não é "canto do desenho", é coordenada fora de escala. */
    var limite = Math.max(d90 * 3, d50 * 10, 1e-6);

    var dentro = [], fora = 0;
    for (i = 0; i < itens.length; i++) {
      if (dists[i] > limite) { fora++; } else { dentro.push(itens[i]); }
    }
    /* Se "muitos" estão longe, o desenho é espalhado mesmo — não recorta nada. */
    if (fora === 0 || fora > itens.length * 0.10 || dentro.length < 3) {
      return { bb: total, fora: 0, usouPercentil: false };
    }

    var bb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (i = 0; i < dentro.length; i++) {
      if (dentro[i].minX < bb.minX) { bb.minX = dentro[i].minX; }
      if (dentro[i].minY < bb.minY) { bb.minY = dentro[i].minY; }
      if (dentro[i].maxX > bb.maxX) { bb.maxX = dentro[i].maxX; }
      if (dentro[i].maxY > bb.maxY) { bb.maxY = dentro[i].maxY; }
    }
    bb.w = Math.max(bb.maxX - bb.minX, 1e-9);
    bb.h = Math.max(bb.maxY - bb.minY, 1e-9);
    return { bb: bb, fora: fora, usouPercentil: true };
  }

  /* ══════════════════ desenho ══════════════════ */

  function corCss(rgb, modo) {
    if (modo === 'pb') { return '#000000'; }
    var r = rgb[0], g = rgb[1], b = rgb[2];
    /* fundo é branco: cor clara demais fica invisível — escurece mantendo o tom */
    var lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (lum > 205) {
      var f = 205 / Math.max(1, lum);
      r = Math.round(r * f); g = Math.round(g * f); b = Math.round(b * f);
      if (r > 235 && g > 235 && b > 235) { return '#000000'; }
    }
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  /**
   * Desenha o modelo no canvas ajustado à página.
   * opcoes = {cores:'pb'|'cad', espessuras:true|false}
   */
  function renderiza(modelo, canvas, pagina, fator, opcoes) {
    opcoes = opcoes || {};
    var modoCor = opcoes.cores === 'cad' ? 'cad' : 'pb';
    var pg = PAGINAS[pagina] || PAGINAS.a4r;
    var W = Math.round(pg.w * fator), H = Math.round(pg.h * fator);
    canvas.width = W; canvas.height = H;
    var cx = canvas.getContext('2d');
    cx.fillStyle = '#ffffff';
    cx.fillRect(0, 0, W, H);

    var rb = bboxRobusto(modelo);
    var bb = rb.bb;
    if (!bb) { return { ok: false, motivo: 'sem geometria 2D reconhecível' }; }

    var margem = 26 * fator;
    var esc = Math.min((W - margem * 2) / bb.w, (H - margem * 2) / bb.h);
    var offX = (W - bb.w * esc) / 2 - bb.minX * esc;
    var offY = (H - bb.h * esc) / 2 + bb.maxY * esc;
    function tx(x) { return offX + x * esc; }
    function ty(y) { return offY - y * esc; }

    /* 1 mm de lineweight em px (a página tem 2,835 pt/mm) */
    var mmPx = 2.8346 * fator;
    cx.lineJoin = 'round';
    cx.lineCap = 'round';

    /* ── 1. preenchimentos ── */
    var i, j, g;
    for (i = 0; i < modelo.fills.length; i++) {
      g = modelo.fills[i].pts;
      if (g.length < 3) { continue; }
      cx.fillStyle = modoCor === 'pb' ? '#c8c8c8' : corCss(modelo.fills[i].cor, modoCor);
      cx.beginPath();
      cx.moveTo(tx(g[0].x), ty(g[0].y));
      for (j = 1; j < g.length; j++) { cx.lineTo(tx(g[j].x), ty(g[j].y)); }
      cx.closePath();
      cx.fill();
    }

    /* ── 2. traços (agrupados por cor+espessura: menos troca de estado) ── */
    var grupos = {};
    for (i = 0; i < modelo.polis.length; i++) {
      var pl = modelo.polis[i];
      var lwPx = opcoes.espessuras === false ? 1 : Math.max(0.8 * fator, pl.lw * mmPx);
      var chave = corCss(pl.cor, modoCor) + '|' + lwPx.toFixed(2);
      if (!grupos[chave]) { grupos[chave] = []; }
      grupos[chave].push(pl.pts);
    }
    for (var ch in grupos) {
      if (!Object.prototype.hasOwnProperty.call(grupos, ch)) { continue; }
      var part = ch.split('|');
      cx.strokeStyle = part[0];
      cx.lineWidth = parseFloat(part[1]);
      cx.beginPath();
      var lista = grupos[ch];
      for (i = 0; i < lista.length; i++) {
        g = lista[i];
        cx.moveTo(tx(g[0].x), ty(g[0].y));
        for (j = 1; j < g.length; j++) { cx.lineTo(tx(g[j].x), ty(g[j].y)); }
      }
      cx.stroke();
    }

    /* ── 3. pontos (cruzeta de tamanho fixo em tela) ── */
    var rPt = 1.6 * fator;
    for (i = 0; i < (modelo.pontos || []).length; i++) {
      var pt = modelo.pontos[i];
      cx.strokeStyle = corCss(pt.cor, modoCor);
      cx.lineWidth = Math.max(0.7 * fator, 0.18 * mmPx);
      cx.beginPath();
      cx.moveTo(tx(pt.x) - rPt, ty(pt.y)); cx.lineTo(tx(pt.x) + rPt, ty(pt.y));
      cx.moveTo(tx(pt.x), ty(pt.y) - rPt); cx.lineTo(tx(pt.x), ty(pt.y) + rPt);
      cx.stroke();
    }

    /* ── 4. textos (por último: nada os cobre) ── */
    var textosDesenhados = 0;
    for (i = 0; i < modelo.textos.length; i++) {
      var t = modelo.textos[i];
      var hpx = t.h * esc;
      if (hpx < 3.2) { continue; }              /* ilegível: melhor não sujar */
      if (hpx > H * 0.5) { continue; }          /* altura absurda: dado ruim */
      cx.fillStyle = corCss(t.cor, modoCor);
      cx.save();
      cx.translate(tx(t.x), ty(t.y));
      if (t.rot) { cx.rotate(-t.rot); }
      cx.font = hpx.toFixed(1) + 'px Arial, Helvetica, sans-serif';
      cx.textAlign = t.halign === 1 ? 'center' : (t.halign === 2 ? 'right' : 'left');
      cx.textBaseline = t.valign === 3 ? 'top' : (t.valign === 2 ? 'middle' : 'alphabetic');
      cx.fillText(t.texto, 0, 0);
      cx.restore();
      textosDesenhados++;
    }

    return {
      ok: true, bb: bb, escala: esc,
      polis: modelo.polis.length, fills: modelo.fills.length,
      textos: textosDesenhados, pontos: (modelo.pontos || []).length,
      recortado: rb.usouPercentil, fora: rb.fora,
      ignorados: modelo.ignorados, avisos: modelo.avisos
    };
  }

  function canvasParaPdf(PDFLib, canvas, pagina) {
    var pg = PAGINAS[pagina] || PAGINAS.a4r;
    var durl = canvas.toDataURL('image/png');
    return PDFLib.PDFDocument.create().then(function (doc) {
      return doc.embedPng(durl).then(function (img) {
        var page = doc.addPage([pg.w, pg.h]);
        page.drawImage(img, { x: 0, y: 0, width: pg.w, height: pg.h });
        return doc.save();
      });
    });
  }

  /* ══════════════════════ PDF VETORIAL ══════════════════════════════════════
     🔴 POR QUE ISTO SUBSTITUIU O PDF DE IMAGEM (medido em 12/08/2026 com um
     arquivo real de 9,6 MB / 9.673 entidades):

     O caminho antigo embutia o PNG do canvas. Consequências, todas visíveis:
       · texto virava PIXEL — e o render descartava tudo abaixo de 3,2 px, o que
         nesse arquivo apagou 504 dos 572 textos (cotas, tags, legendas). O
         desenho chegava sem a informação que faz dele um desenho TÉCNICO;
       · zoom no PDF mostrava borrão, porque não havia vetor por baixo;
       · nada era selecionável, pesquisável ou medível;
       · o arquivo ficava grande à toa.

     Aqui a geometria vai como GEOMETRIA e o texto como TEXTO. O tamanho pequeno
     deixa de ser motivo para descartar: num PDF vetorial, quem resolve o texto
     de 0,8 pt é o zoom do leitor, e apagá-lo seria jogar fora o dado.

     Os traços são agrupados por cor+espessura e emitidos como UM path por grupo
     — com 147 mil segmentos, um path por segmento produziria um PDF absurdo.
     ═════════════════════════════════════════════════════════════════════════ */

  /** Piso do texto no PDF: menor que isto nem o zoom recupera, e o leitor de
      PDF pode arredondar para zero. Não é filtro de descarte — é piso. */
  var PDF_TXT_MIN = 0.35;

  function corPdf(PDFLib, cor, modoCor) {
    if (modoCor === 'pb') { return PDFLib.rgb(0, 0, 0); }
    var c = cor || [0, 0, 0];
    /* branco puro em fundo branco desapareceria: o CAD desenha em fundo escuro */
    if (c[0] > 245 && c[1] > 245 && c[2] > 245) { return PDFLib.rgb(0, 0, 0); }
    return PDFLib.rgb(c[0] / 255, c[1] / 255, c[2] / 255);
  }

  /**
   * Monta o PDF VETORIAL do modelo.
   *
   * @param PDFLib  a lib
   * @param modelo  saída de normalizaDwgDb / normalizaDxf
   * @param pagina  chave de PAGINAS
   * @param opt     { cores: 'cad'|'pb', margem: pt, titulo: string }
   * @return Promise<Uint8Array>
   */
  function modeloParaPdfVetorial(PDFLib, modelo, pagina, opt) {
    opt = opt || {};
    var pg = PAGINAS[pagina] || PAGINAS.a4r;
    var modoCor = opt.cores === 'pb' ? 'pb' : 'cad';
    var marg = ehNum(opt.margem) ? opt.margem : 18;

    var rb = bboxRobusto(modelo);
    var bb = rb.bb;
    if (!bb) { return Promise.reject(new Error('desenho sem geometria reconhecida')); }

    var W = pg.w - marg * 2, H = pg.h - marg * 2;
    var esc = Math.min(W / bb.w, H / bb.h);
    if (!ehNum(esc) || esc <= 0) { return Promise.reject(new Error('escala inválida')); }
    /* centraliza o desenho na folha */
    var offX = marg + (W - bb.w * esc) / 2;
    var offY = marg + (H - bb.h * esc) / 2;
    /* PDF tem Y para cima, como o CAD — não inverte (o canvas é que invertia) */
    function TX(x) { return offX + (x - bb.minX) * esc; }
    function TY(y) { return offY + (y - bb.minY) * esc; }

    return PDFLib.PDFDocument.create().then(function (doc) {
      return doc.embedFont(PDFLib.StandardFonts.Helvetica).then(function (fonte) {
        var page = doc.addPage([pg.w, pg.h]);
        var i, j, p, t;

        /* ── 1. preenchimentos (hachuras/sólidos) primeiro: nada os cobre ── */
        for (i = 0; i < modelo.fills.length; i++) {
          var f = modelo.fills[i];
          if (!f.pts || f.pts.length < 3) { continue; }
          var dF = [];
          for (j = 0; j < f.pts.length; j++) {
            p = f.pts[j];
            if (!ehNum(p.x) || !ehNum(p.y)) { continue; }
            dF.push((j === 0 ? 'M' : 'L') + TX(p.x).toFixed(2) + ' ' + TY(p.y).toFixed(2));
          }
          if (dF.length < 3) { continue; }
          page.drawSvgPath(dF.join(' ') + ' Z', {
            x: 0, y: pg.h,                    /* drawSvgPath usa Y invertido */
            color: corPdf(PDFLib, f.cor, modoCor),
            borderWidth: 0, opacity: 0.85, scale: 1
          });
        }

        /* ── 2. traços, agrupados por cor+espessura ── */
        var grupos = {}, ch;
        for (i = 0; i < modelo.polis.length; i++) {
          var po = modelo.polis[i];
          if (!po.pts || po.pts.length < 2) { continue; }
          var lwPt = Math.max(0.08, num(po.lw, 0.25) * 2.834645);   /* mm → pt */
          var c = modoCor === 'pb' ? [0, 0, 0] : (po.cor || [0, 0, 0]);
          ch = c[0] + ',' + c[1] + ',' + c[2] + '|' + lwPt.toFixed(2);
          if (!grupos[ch]) { grupos[ch] = { cor: c, lw: lwPt, d: [] }; }
          var g = grupos[ch].d;
          for (j = 0; j < po.pts.length; j++) {
            p = po.pts[j];
            if (!ehNum(p.x) || !ehNum(p.y)) { continue; }
            g.push((j === 0 ? 'M' : 'L') + TX(p.x).toFixed(2) + ' ' + TY(p.y).toFixed(2));
          }
        }
        /* 🔴 FATIAR o path é obrigatório: com 147 mil segmentos num único
           drawSvgPath o pdf-lib estoura com "Maximum call stack size exceeded"
           (ele espalha o array de comandos em chamada de função). Fatias de
           MAX_SEG comandos passam longe do limite e o PDF sai idêntico — cada
           fatia recomeça com M, então não há linha fantasma ligando fatias. */
        var MAX_SEG = 2000;
        var nGrupos = 0, nFatias = 0;
        for (ch in grupos) {
          if (!Object.prototype.hasOwnProperty.call(grupos, ch)) { continue; }
          var gr = grupos[ch];
          if (!gr.d.length) { continue; }
          var estilo = {
            x: 0, y: pg.h,
            borderColor: corPdf(PDFLib, gr.cor, modoCor),
            borderWidth: gr.lw,
            borderLineCap: 1,
            scale: 1
          };
          for (var s0 = 0; s0 < gr.d.length; s0 += MAX_SEG) {
            var fatia = gr.d.slice(s0, s0 + MAX_SEG);
            /* ⚠️ SOBREPOSIÇÃO de um comando: se a fatia começa em L, ela é a
               continuação de uma polilinha, e o ponto anterior está na fatia
               passada. Sem repetir esse ponto como M, UM segmento a cada 2000
               desaparece — buraco sutil que ninguém liga ao fatiamento. */
            if (s0 > 0 && fatia.length && fatia[0].charAt(0) === 'L') {
              var ant = gr.d[s0 - 1];
              fatia.unshift('M' + ant.slice(1));
            }
            page.drawSvgPath(fatia.join(' '), estilo);
            nFatias++;
          }
          nGrupos++;
        }

        /* ── 3. textos: TEXTO de verdade, sem descarte por tamanho ── */
        var nTxt = 0, nTxtPequeno = 0;
        for (i = 0; i < modelo.textos.length; i++) {
          t = modelo.textos[i];
          if (!ehNum(t.x) || !ehNum(t.y) || !t.texto) { continue; }
          var tam = t.h * esc;
          if (tam < PDF_TXT_MIN) { tam = PDF_TXT_MIN; nTxtPequeno++; }
          if (tam > pg.h) { continue; }                  /* dado ruim, não texto */
          var txt = String(t.texto).replace(/[^\x20-\x7E¡-ÿ]/g, '');
          if (txt === '') { continue; }
          var x = TX(t.x), y = TY(t.y);
          /* alinhamento: o PDF desenha da esquerda, então desloco quando o CAD
             pediu centro/direita — sem isso a cota sai fora da linha de cota */
          if (t.halign === 1 || t.halign === 2) {
            var larg = fonte.widthOfTextAtSize(txt, tam);
            x -= t.halign === 1 ? larg / 2 : larg;
          }
          try {
            page.drawText(txt, {
              x: x, y: y, size: tam, font: fonte,
              color: corPdf(PDFLib, t.cor, modoCor),
              rotate: t.rot ? PDFLib.radians(t.rot) : undefined
            });
            nTxt++;
          } catch (e) { /* um texto problemático não derruba o PDF inteiro */ }
        }

        /* ── 4. pontos ── */
        for (i = 0; i < (modelo.pontos || []).length; i++) {
          p = modelo.pontos[i];
          if (!ehNum(p.x) || !ehNum(p.y)) { continue; }
          page.drawCircle({ x: TX(p.x), y: TY(p.y), size: 0.6,
                            color: corPdf(PDFLib, p.cor, modoCor) });
        }

        return doc.save().then(function (bytes) {
          bytes.meta = {
            escala: esc, bb: bb, grupos: nGrupos,
            textos: nTxt, textosNoPiso: nTxtPequeno, fatias: nFatias,
            polis: modelo.polis.length, fills: modelo.fills.length,
            recortado: rb.usouPercentil, fora: rb.fora
          };
          return bytes;
        });
      });
    });
  }

  export const NXCAD = {
    PAGINAS: PAGINAS,
    IGNORADAS: IGNORADAS,
    normalizaDxf: normalizaDxf,
    normalizaDwgDb: normalizaDwgDb,
    bboxDe: bboxDe,
    bboxRobusto: bboxRobusto,
    renderiza: renderiza,
    canvasParaPdf: canvasParaPdf,
    modeloParaPdfVetorial: modeloParaPdfVetorial,
    poliComBulge: poliComBulge,
    splinePts: splinePts,
    aciRgb: aciRgb
  };
