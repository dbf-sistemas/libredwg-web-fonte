/* SPDX-License-Identifier: GPL-3.0-or-later
   [NX-LICENCAS] Decisão G4-1 do Gate 4: este arquivo roda no mesmo worker que o
   LibreDWG (GPLv3) e por isso é distribuído sob a GNU GPL, versão 3 ou
   posterior. Copyright (C) 2026 DBF Sistemas. O texto da licença e o
   código-fonte do LibreDWG estão em /licencas. Este arquivo é servido sem
   minificação: o que o navegador recebe é o próprio código-fonte. */
/* [NX-CAD] [NX-CAD-WORKER] Leitor de DWG isolado num worker de módulo.

   POR QUE UM WORKER: o LibreDWG em WebAssembly (libredwg-web 0.8.8) monta as
   funções de ligação com Function(), o que exige 'unsafe-eval'. A página não
   pode ter isso (CSP estrita, com nonce). Este arquivo recebe do servidor uma
   CSP PRÓPRIA (.htaccess e scripts/servidor-local.php):
     default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self'
   O worker não tem DOM, não lê cookie nem a página, só fala por mensagem e só
   carrega código do próprio site. Ler o DWG fora da tela também evita travar
   a página num desenho grande.

   Protocolo (página → worker): {tipo:'ler', id, buf:ArrayBuffer, urls:{libredwg, wasm, motor}}
   (worker → página): {tipo:'progresso', feito, total, etaSeg} · {tipo:'lendo', id}
   · {tipo:'modelo', id, modelo} · {tipo:'erro', id, mensagem}

   O arquivo NUNCA sai do aparelho: o único pedido de rede é o do motor (.wasm),
   do próprio site. Autoria: DBF Sistemas. */

let motorP = null;

async function baixaWasm(url) {
  const r = await fetch(url, { credentials: 'same-origin' });
  if (!r.ok || !r.body) { throw new Error('não foi possível baixar o motor CAD (http ' + r.status + ')'); }
  let total = Number(r.headers.get('content-length')) || 0;
  const leitor = r.body.getReader();
  const partes = [];
  let feito = 0;
  const t0 = Date.now();
  let ultimoAviso = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) { break; }
    partes.push(value);
    feito += value.length;
    /* comprimido na rede, o content-length não bate com os bytes lidos: total desconhecido */
    if (total && feito > total) { total = 0; }
    const agora = Date.now();
    if (agora - ultimoAviso > 120) {
      ultimoAviso = agora;
      const seg = (agora - t0) / 1000;
      const taxa = seg > 0.2 ? feito / seg : 0;
      const etaSeg = total > feito && taxa > 0 ? Math.ceil((total - feito) / taxa) : null;
      postMessage({ tipo: 'progresso', feito, total, etaSeg });
    }
  }
  postMessage({ tipo: 'progresso', feito, total: total || feito, etaSeg: null });
  const bytes = new Uint8Array(feito);
  let pos = 0;
  for (const p of partes) { bytes.set(p, pos); pos += p.length; }
  return bytes;
}

function carregaMotor(urls) {
  if (motorP) { return motorP; }
  motorP = (async () => {
    const [lib, cad, wasm] = await Promise.all([import(urls.libredwg), import(urls.motor), baixaWasm(urls.wasm)]);
    const instancia = await lib.createModule({ wasmBinary: wasm });
    return { ld: lib.LibreDwg.createByWasmInstance(instancia), tipos: lib.Dwg_File_Type, NXCAD: cad.NXCAD };
  })();
  motorP.catch(() => { motorP = null; });
  return motorP;
}

self.addEventListener('message', async (ev) => {
  const m = ev.data || {};
  if (m.tipo !== 'ler') { return; }
  try {
    const motor = await carregaMotor(m.urls || {});
    postMessage({ tipo: 'lendo', id: m.id });
    /* erro lançado pelo LibreDWG segue com a mensagem dele, como na loja */
    const dwg = motor.ld.dwg_read_data(m.buf, motor.tipos.DWG);
    if (!dwg) {
      throw new Error('o LibreDWG não conseguiu abrir este DWG — exporte como DXF no seu CAD (Salvar como → DXF) e converta aqui.');
    }
    const db = motor.ld.convert(dwg);
    try { motor.ld.dwg_free(dwg); } catch (e) { /* memória do wasm */ }
    postMessage({ tipo: 'modelo', id: m.id, modelo: motor.NXCAD.normalizaDwgDb(db) });
  } catch (e) {
    postMessage({ tipo: 'erro', id: m.id, mensagem: String((e && e.message) || e) });
  }
});
