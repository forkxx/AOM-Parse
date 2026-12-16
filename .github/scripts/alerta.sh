#!/usr/bin/env bash
# Aviso de falha dos workflows agendados (sugestão 19 da auditoria): abre uma issue quando o workflow falha
# `LIMITE` vezes seguidas e fecha quando ele volta a funcionar. A issue notifica o dono do repositório por e-mail.
#   alerta.sh <arquivo do workflow> <título da issue> <success|failure> [limite]
set -euo pipefail
workflow="$1"; title="$2"; outcome="$3"; limit="${4:-2}"
repo="$GITHUB_REPOSITORY"
open=$(gh api "repos/$repo/issues?state=open&labels=alerta&per_page=50" --jq "[.[] | select(.title == \"$title\")][0].number // empty")
if [ "$outcome" = "success" ]; then
  if [ -n "$open" ]; then
    gh api "repos/$repo/issues/$open/comments" -f body="Voltou a funcionar: $GITHUB_SERVER_URL/$repo/actions/runs/$GITHUB_RUN_ID" >/dev/null
    gh api -X PATCH "repos/$repo/issues/$open" -f state=closed >/dev/null
    echo "Issue #$open fechada."
  fi
  exit 0
fi
# Esta execução falhou: conta quantas das últimas terminaram em falha, contando esta.
failed=1
if [ "$limit" -gt 1 ]; then
  # As anteriores precisam ser todas falhas (a sequência para no primeiro sucesso).
  prev=$(gh api "repos/$repo/actions/workflows/$workflow/runs?status=completed&per_page=$((limit - 1))" \
    --jq '[.workflow_runs[] | select(.id != '"$GITHUB_RUN_ID"') | .conclusion] | index("success") // length')
  failed=$((prev + 1))
fi
if [ "$failed" -lt "$limit" ]; then echo "Falha $failed de $limit seguidas: sem issue ainda."; exit 0; fi
log=$(gh api "repos/$repo/actions/runs/$GITHUB_RUN_ID/jobs" --jq '[.jobs[].steps[] | select(.conclusion == "failure") | .name] | join(", ")')
body="O workflow falhou $failed vezes seguidas.

- Última execução: $GITHUB_SERVER_URL/$repo/actions/runs/$GITHUB_RUN_ID
- Passo com erro: ${log:-?}

Se o log mostrar o erro 7500 da Cloudflare, o banco D1 atingiu a cota diária de gravações e volta sozinho à meia-noite UTC (21h em Brasília). Esta issue fecha sozinha quando o workflow voltar a funcionar."
if [ -n "$open" ]; then
  gh api "repos/$repo/issues/$open/comments" -f body="$body" >/dev/null
else
  gh api "repos/$repo/issues" -f title="$title" -f body="$body" -f "labels[]=alerta" >/dev/null
  echo "Issue aberta: $title"
fi
