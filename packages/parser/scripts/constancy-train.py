"""Treina o modelo da nota de constância e grava packages/parser/src/constancyModel.ts (veja constancy.ts).

Uso: python3 constancy-train.py contas.json saida.ts [ids-de-fora.json]

- contas.json: [{"id": 1, "person": 1, "rows": [{"fp": ReplayFingerprint}, ...]}, ...], as impressões digitais do banco
  (collector/src/load-rows.ts) por conta; `person` junta contas da mesma pessoa, quando se sabe.
- ids-de-fora.json: lista de `person` que ficam fora do treino (as contas usadas para conferir o resultado).

Passos: medidas padronizadas por partida → 120 componentes principais → separa a variação entre partidas da mesma conta
(vira 1) da variação entre contas (`between`). Precisa só do numpy. A ordem das medidas é a mesma do constancy.ts.
"""
import base64
import datetime
import json
import sys
from collections import defaultdict

import numpy as np

DIMS = 120
# Limite de cada medida, em desvios-padrão (o mesmo CLIP do constancy.ts).
CLIP = 1.75
MAX_EAPM = 300
MIN_REPLAYS = 3
LOG, LOG1P, SQRT, ID = (lambda v: np.log(max(v, 1e-2))), np.log1p, np.sqrt, (lambda v: v)
SCALARS = [
    ('eapm', LOG), ('eapmEarly', LOG), ('eapmMid', LOG), ('eapmLate', LOG), ('cgFirstSec', LOG1P), ('cgAssignPerMin', LOG1P),
    ('cgRedoFrac', ID), ('cgCommandFrac', ID), ('shiftTask', SQRT), ('shiftBuild', ID), ('trainBurst', ID),
    ('autoqueuePerMin', LOG1P), ('prequeuePerMin', LOG1P), ('trainPerBatch', LOG1P), ('cancelQueuePerMin', LOG1P),
    ('unitsPerTask', ID), ('singleUnitFrac', ID), ('groundFrac', ID), ('repeatFrac', ID), ('rallyPerBuild', LOG1P),
    ('stancePerMin', LOG1P), ('formationPerMin', LOG1P), ('deletePerMin', LOG1P), ('stopPerMin', LOG1P),
    ('firstMinuteActions', LOG1P), ('firstResearchSec', LOG), ('firstBuildSec', LOG1P), ('classicalSec', LOG),
    ('heroicSec', LOG), ('povSelectPerMin', LOG), ('povRecallPerMin', LOG1P),
]
DISTS = [('cgAssignKeys', 10), ('cgRoleKeys', 20), ('cgOpeningKeys', 10), ('cgUseKeys', 10), ('mix', 13), ('bigrams', 169), ('intervals', 8)]


def vector(f):
    out = [np.nan if f.get(k) is None else t(f[k]) for k, t in SCALARS]
    for k, n in DISTS:
        v = f.get(k)
        if v is None:
            out += [0.0 if k.startswith('cg') else np.nan] * n
            continue
        if isinstance(v, dict):  # lista esparsa: {i: posições, v: valores}
            dense = np.zeros(n)
            dense[v['i']] = v['v']
            v = dense
        out += list(np.sqrt(np.maximum(v, 0)))
    return out + [0.0 if f.get('cgAssignKeys') is None else 1.0]


def train(R, person):
    mean, sd = np.nanmean(R, 0), np.nanstd(R, 0) + 1e-3
    z = np.clip((R - mean) / sd, -CLIP, CLIP)
    z[np.isnan(z)] = 0
    V = np.linalg.svd(z, full_matrices=False)[2][:DIMS].T
    y = z @ V
    rows = defaultdict(list)
    for i, p in enumerate(person):
        rows[p].append(i)
    within, total, means, counts = np.zeros((DIMS, DIMS)), 0, [], []
    for p in sorted(rows):
        x = y[rows[p]]
        n = len(x)
        if n < MIN_REPLAYS:
            continue
        d = x - x.mean(0)
        within += d.T @ d * n / (n - 1)
        total += n
        means.append(x.mean(0))
        counts.append(n)
    within /= total
    w, v = np.linalg.eigh(np.cov(np.array(means).T) - within * np.mean(1 / np.array(counts)))
    between = (v * np.maximum(w, 1e-3)) @ v.T
    L = np.linalg.inv(np.linalg.cholesky(within + 1e-3 * np.eye(DIMS)))
    l, v = np.linalg.eigh(L @ between @ L.T)
    P = V @ (v.T @ L).T
    return mean, sd, P, np.maximum(l, 0), (z @ P).mean(0)


def b64(a, t='<f4'):
    return base64.b64encode(np.asarray(a).astype(t).tobytes()).decode()


accounts = json.load(open(sys.argv[1]))
skip = set(json.load(open(sys.argv[3]))) if len(sys.argv) > 3 else set()
R, person = [], []
for a in accounts:
    if a['person'] in skip:
        continue
    for r in a['rows']:
        f = r['fp']['features']
        if f['eapm'] <= MAX_EAPM:
            R.append(vector(f))
            person.append(a['person'])
mean, sd, P, l, m0 = train(np.array(R, float), person)
keep = l > 1e-3
P, l, m0 = P[:, keep], l[keep], m0[keep]
scale = np.abs(P).max(0) / 32767
q = np.round(P / scale).T
open(sys.argv[2], 'w').write(f"""/**
 * Modelo da nota de constância (constancy.ts), gerado por scripts/constancy-train.py em {datetime.date.today():%d/%m/%Y}
 * com {len(R)} partidas de {len(set(person))} contas. Não edite à mão.
 * Números em base64: f32 little-endian; `weights` é i16 (uma linha por dimensão), multiplicado por `scale`.
 */
export const CONSTANCY_MODEL = {{
  inputs: {P.shape[0]},
  dims: {P.shape[1]},
  mean: '{b64(mean)}',
  sd: '{b64(sd)}',
  offset: '{b64(m0)}',
  between: '{b64(l)}',
  scale: '{b64(scale)}',
  weights: '{b64(q, '<i2')}',
}} as const
""")
print(f'{len(R)} partidas, {len(set(person))} contas, {P.shape[1]} dimensões')
