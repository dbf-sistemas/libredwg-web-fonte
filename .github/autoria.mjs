/* DBF NEXUS — checagem de autoria. Autoria: DBF Sistemas.          [NX-AUTORIA]
   Regra 17 do projeto e decisão G5-5 do Gate 5: a autoria pública é sempre
   "DBF Sistemas". Reprova nome de pessoa em arquivo de texto e, com --commits,
   em autor, committer e tag do git.

   Usos:
     node scripts/autoria.mjs app public migrations scripts tests .github
         (CI deste repositório: tudo que vira página, metadado ou dado)
     node autoria.mjs --commits "DBF Sistemas" .
         (CI do repositório público da E-18: arquivos e todo o histórico)

   Sem dependência: só módulos do Node. Sai com 1 se achar algo. */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/* O nome e as formas dele: com espaço, ponto, hífen ou junto (e-mail e usuário do GitHub). */
export const PROIBIDO = /denis[\s._-]*bispo/iu;
const IGNORAR = new Set(['.git', 'node_modules', 'vendor', 'storage']);
const TAMANHO_MAXIMO = 8 * 1024 * 1024;

/** Arquivo binário: tem byte nulo no começo. */
function binario(buf) {
  return buf.subarray(0, 8192).includes(0);
}

function* arquivos(caminho) {
  const st = fs.statSync(caminho);
  if (st.isFile()) { yield caminho; return; }
  for (const nome of fs.readdirSync(caminho)) {
    if (IGNORAR.has(nome)) continue;
    yield* arquivos(path.join(caminho, nome));
  }
}

/** Procura o nome nos arquivos de texto. Devolve "arquivo:linha". */
export function conferirArquivos(caminhos) {
  const achados = [];
  for (const raiz of caminhos) {
    if (!fs.existsSync(raiz)) continue;
    for (const arq of arquivos(raiz)) {
      if (fs.statSync(arq).size > TAMANHO_MAXIMO) continue;
      const buf = fs.readFileSync(arq);
      if (binario(buf)) continue;
      const linhas = buf.toString('utf8').split('\n');
      linhas.forEach((l, i) => {
        if (PROIBIDO.test(l)) achados.push(`${arq.split(path.sep).join('/')}:${i + 1}`);
      });
      if (PROIBIDO.test(path.basename(arq))) achados.push(`${arq.split(path.sep).join('/')} (nome do arquivo)`);
    }
  }
  return achados;
}

/**
 * Confere o histórico: todo autor é `autor`; committer é `autor` ou o GitHub
 * (merge feito pelo site); nenhum campo leva o nome proibido; tag anotada
 * também. `linhas` vem de git log/for-each-ref (separado por tab).
 */
export function conferirHistorico(commits, tags, autor) {
  const achados = [];
  for (const l of commits) {
    if (!l.trim()) continue;
    const [hash, an, ae, cn, ce] = l.split('\t');
    if (an !== autor) achados.push(`commit ${hash.slice(0, 12)}: autor "${an}" (esperado "${autor}")`);
    if (cn !== autor && cn !== 'GitHub') achados.push(`commit ${hash.slice(0, 12)}: committer "${cn}"`);
    if ([an, ae, cn, ce].some((x) => PROIBIDO.test(x || ''))) achados.push(`commit ${hash.slice(0, 12)}: nome de pessoa no autor ou no e-mail`);
  }
  for (const l of tags) {
    if (!l.trim()) continue;
    const [nome, tn, te] = l.split('\t');
    if ((tn && tn !== autor) || PROIBIDO.test(`${tn} ${te}`)) achados.push(`tag ${nome}: "${tn}"`);
  }
  return achados;
}

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n');
}

function principal(argv) {
  const caminhos = [];
  let autor = '';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--commits') { autor = argv[++i] || ''; continue; }
    caminhos.push(argv[i]);
  }
  if (caminhos.length === 0) caminhos.push('.');
  const achados = conferirArquivos(caminhos);
  if (autor) {
    const cwd = fs.statSync(caminhos[0]).isDirectory() ? caminhos[0] : '.';
    achados.push(...conferirHistorico(
      git(['log', '--all', '--format=%H%x09%an%x09%ae%x09%cn%x09%ce'], cwd),
      git(['for-each-ref', 'refs/tags', '--format=%(refname:short)%x09%(taggername)%x09%(taggeremail)'], cwd),
      autor,
    ));
  }
  if (achados.length > 0) {
    console.error('REPROVADO: nome de pessoa fora do lugar (a autoria publica e "DBF Sistemas", regra 17 e G5-5).');
    for (const a of achados) console.error('  ' + a);
    return 1;
  }
  console.log(`APROVADO: autoria conferida em ${caminhos.join(', ')}${autor ? ` e no historico do git (autor "${autor}")` : ''}.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = principal(process.argv.slice(2));
}
