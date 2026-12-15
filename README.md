# libredwg-web-fonte

Código-fonte completo do **libredwg-web 0.8.8** (LibreDWG compilado para o navegador), sob a **GNU GPL versão 3**, usado pelo conversor de DWG do [DBF NEXUS](https://dbfnexus.com.br/conversor-dwg-pdf). Mantido pela DBF Sistemas para cumprir a GPLv3: quem recebe o programa pelo site recebe também o caminho para este código.

A lista de todas as bibliotecas e licenças do site está em https://dbfnexus.com.br/licencas.

## O que está aqui

| Pasta | Conteúdo | Origem | Alterações |
|---|---|---|---|
| `libredwg-web/` | libredwg-web na tag `v0.8.8`, commit `26f9929134c88d6058bd48d201efebe638e21d89` | https://github.com/mlightcad/libredwg-web | nenhuma |
| `libredwg-web/jsmn/` | submódulo `jsmn` no commit `85695f3d5903b1cd5b4030efe50db3b4f5f3c928`, que a tag usa e que o pacote `.tar.gz` do GitHub não traz (licença MIT) | https://github.com/zserge/jsmn | nenhuma |
| `dbf-nexus/` | `cad-worker.mjs` e `cad-motor.mjs`, os dois arquivos do site que rodam no mesmo worker do LibreDWG, distribuídos sob a GPL-3.0-or-later | DBF NEXUS | são o código-fonte legível, igual ao que o site serve |
| `LICENSE` | texto da GPLv3, cópia do `libredwg-web/COPYING` | — | — |

Os arquivos que o site serve (`dist/libredwg-web.js`, `wasm/libredwg-web.js` e `wasm/libredwg-web.wasm`) são os do pacote `@mlightcad/libredwg-web@0.8.8` publicado no npm, sem alteração. O site confere cada um pelo hash SHA-384 antes de publicar.

A autoria do LibreDWG, do libredwg-web e do jsmn é de quem consta nos próprios arquivos. Este repositório traz a árvore de cada versão num commit só, sem o histórico original; o histórico completo está nos endereços de origem.

## Pedir uma cópia

Se este endereço deixar de responder, peça uma cópia a contato@dbfnexus.com.br. A DBF Sistemas fornece o código sem custo, como manda a GPLv3.

## Autoria

DBF Sistemas. Todo commit e toda tag deste repositório saem com o autor "DBF Sistemas", e a verificação em `.github/workflows/autoria.yml` confere isso a cada envio.
