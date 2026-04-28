# Graph-Based Slop Detection — Research TODO

These are academic findings that could be implemented as a pre-filter or post-filter
on the PPR feed. None of these require content analysis — pure graph topology.
The `recommendation_edges` table is the graph (source_video_id → target_video_id).

---

## 1. TrustRank / Anti-TrustRank
**Already 90% done — the system IS TrustRank.**

PPR from high-rated seeds IS TrustRank. The missing piece is the "Spam Mass" signal:

```
spam_mass(v) = (ppr_global(v) - ppr_from_trusted_seeds(v)) / ppr_global(v)
```

- `ppr_global` = PPR with uniform seeds (all nodes equal weight)
- `ppr_trusted` = PPR with only 7+ rated videos as seeds (already computed as `ppr_scores`)
- High spam_mass → popular globally but NOT popular from your taste seeds → slop candidate

**To implement:**
1. Add `compute_ppr_global()` that runs PPR with a uniform seed vector over all nodes
2. Store result in a new `ppr_global_scores` table
3. Compute `spam_mass = (global - trusted) / global` per video
4. Expose as a `slop_score` column; use as a filter/penalty multiplier in `get_ppr_feed`

**Papers:**
- Gyöngyi, Z., Garcia-Molina, H., Pedersen, J. — "Combating Web Spam with TrustRank" — VLDB 2004
  https://www.vldb.org/conf/2004/RS15P3.PDF
- Krishnan, V., Raj, R. — "Web Spam Detection with Anti-Trust Rank" — AIRWeb 2005
  http://www-cs-students.stanford.edu/~rashmi/publications/Anti-TrustRank.pdf
- Whang, J.J. et al. — "Fast Asynchronous Anti-TrustRank" — WSDM MIS2 2012
  http://snap.stanford.edu/mis2/files/MIS2_paper_24.pdf

---

## 2. Participation Coefficient (Cross-Community Popularity)
**Formalizes the "absurd popularity across different fields" intuition exactly.**

`PC(v) = 1 - Σ_c (k_vc / k_v)²`

- `k_vc` = number of edges from video `v` to community `c`
- `k_v` = total degree of `v`
- PC ≈ 0 → legitimate niche content (all edges within one topic cluster)
- PC ≈ 1 → "kinless hub" → edges spread uniformly across all clusters → viral slop candidate

**To implement:**
1. `pip install python-louvain networkx` (or `leidenalg` for better quality)
2. Load `recommendation_edges` into a networkx graph
3. Run Louvain community detection → get `community_map: {video_id: community_id}`
4. For each node, compute PC from its edges and the community assignments
5. Store in a new `video_graph_scores` table: `(video_id, participation_coefficient, community_id)`
6. Use as a slop signal: high PC + no explicit rating → candidate for de-prioritization

**Suggested penalty**: multiply PPR score by `(1 - PC * SLOP_PENALTY_WEIGHT)` in `get_ppr_feed`.
Start with `SLOP_PENALTY_WEIGHT = 0.5` and tune.

**Papers:**
- Guimera, R., Amaral, L.A.N. — "Functional Cartography of Complex Metabolic Networks"
  Nature 433, pp. 895–900, 2005. https://www.nature.com/articles/nature03288
- Python implementation: https://github.com/StephanyRajeh/ModularCentralities

**Note**: Requires periodic recomputation as the graph grows. Run after each crawler batch
or on a daily schedule. Graph is sparse so Louvain should be fast.

---

## 3. OddBall — Egonet Anomaly Detection
**Detects star-shaped egonets: one video connected to many unconnected others = bridge/clickbait.**

For each node, examine its "egonet" (node + all neighbors + edges among them).
Normal nodes fit a power law: `E ∝ N^(1+ε)` where E = edge count, N = node count in egonet.
Nodes violating this (e.g., star egonets with E ≈ N, no triangles) are flagged as anomalous.

**Key signals per egonet:**
- `N_i` = number of neighbors
- `E_i` = edges among neighbors (triangle-forming edges)
- `W_i` = total edge weight in egonet
- Outlier score: deviation from the fitted power law across all egonets

**To implement:**
1. `pip install oddball-anomalies` OR use the reference implementation:
   https://github.com/williamcorsel/oddball-anomalies
2. Build egonet stats from `recommendation_edges`
3. Fit power law across all nodes, flag outliers (e.g., top 5% by deviation score)
4. Store `egonet_anomaly_score` in `video_graph_scores`

**Papers:**
- Akoglu, L., McGlohon, M., Faloutsos, C. — "OddBall: Spotting Anomalies in Weighted Graphs"
  PAKDD 2010. https://www.cs.cmu.edu/~christos/courses/826.F11/CMU-ONLY/oddball.pdf
- Open-source Python: https://github.com/williamcorsel/oddball-anomalies

---

## 4. Temporal Burst Detection
**A video that suddenly gains cross-community in-degree = trending/viral signal.**

The `recommendation_edges` table already has `added_at`. Use it:
- Track each video's in-degree over time windows (e.g., per week)
- Compute inter-community in-degree specifically (edges from nodes in OTHER communities)
- A spike in inter-community in-degree = viral spread signal

**To implement:**
1. Query: for each video, count new `recommendation_edges` per time bucket (e.g., weekly)
2. Detect anomalous rate-of-change: `z-score > 2` for new inter-community edges in latest window
3. Store `recency_viral_score` in `video_graph_scores`
4. Time-decay this score: multiply by `exp(-lambda * days_since_spike)`

**Papers:**
- "WeirdNodes: centrality-based anomaly detection on temporal networks"
  Applied Network Science, 2025. https://appliednetsci.springeropen.com/articles/10.1007/s41109-025-00702-1
- "Dynamic Spectral Graph Anomaly Detection" — AAAI 2025
  https://ojs.aaai.org/index.php/AAAI/article/view/33464/35619

---

## 5. FRAUDAR — Dense Bipartite Subgraph Detection
**Detects clusters of mutually cross-recommended low-quality videos inflating each other.**

Slop farms: a tight cluster of videos that all recommend each other, to inflate apparent
popularity. FRAUDAR finds these dense subgraphs even with "camouflage" edges to real content.

This is lower priority — most relevant if you notice a cluster of clearly-bad videos that
keep surfacing together despite low ratings.

**To implement:**
1. `pip install ugfraud` (https://github.com/safe-graph/UGFraud)
   This package includes FRAUDAR, TrustRank, and several other graph fraud detectors
2. Feed `recommendation_edges` as a bipartite graph (or directed graph)
3. Flag returned dense subgraph nodes as slop candidates

**Papers:**
- Hooi, B., Song, H.A., Beutel, A., Shah, N., Shin, K., Faloutsos, C.
  "FRAUDAR: Bounding Graph Fraud in the Face of Camouflage" — KDD 2016 Best Paper
  https://www.cs.cmu.edu/~christos/PUBLICATIONS/kdd16-fraudar.pdf
- Open-source: https://github.com/safe-graph/UGFraud (includes FRAUDAR + TrustRank + EigenSpokes)

---

## 6. EigenSpokes — Spectral Cross-Community Bridge Detection
**SVD of the adjacency matrix: bridge nodes appear as off-spoke outliers.**

Truncated SVD of the recommendation graph adjacency matrix. Legitimate community nodes
cluster on diagonal "spokes" in plots of singular vector pairs. Bridge/slop nodes appear
as off-spoke outliers — they participate in multiple eigenmodes simultaneously.

This is the most expensive method (requires numpy/scipy SVD on the full graph) but
requires no community detection as a prerequisite — it finds the community structure
and bridge nodes simultaneously.

**To implement:**
1. `pip install numpy scipy`
2. Load `recommendation_edges` as a scipy sparse matrix
3. Compute truncated SVD: `U, S, Vt = svds(A, k=20)`
4. For each node, compute its "spoke deviation": distance from the nearest spoke in (U[:,i], U[:,j]) plots
5. Nodes with high deviation across multiple singular vector pairs are bridge nodes

**Papers:**
- Prakash, B.A., Sridharan, A., Seshadri, M., Makhija, S., Faloutsos, C.
  "EigenSpokes: Surprising Patterns and Scalable Community Chipping in Large Graphs"
  PAKDD 2010. https://link.springer.com/chapter/10.1007/978-3-642-13672-6_42

---

## Recommended DB Schema Addition

Add a table to store computed graph scores (run periodically, not per-request):

```sql
CREATE TABLE IF NOT EXISTS video_graph_scores (
    video_id TEXT NOT NULL,
    metric TEXT NOT NULL,           -- 'spam_mass', 'participation_coeff', 'egonet_anomaly', 'viral_burst'
    score REAL NOT NULL,
    community_id INTEGER,           -- from Louvain (only for participation_coeff)
    computed_at REAL NOT NULL,
    PRIMARY KEY (video_id, metric)
);
CREATE INDEX IF NOT EXISTS idx_vgs_metric ON video_graph_scores(metric, score DESC);
```

---

## Suggested Implementation Order

1. **Spam Mass** (TrustRank complement) — easiest, reuses existing PPR infrastructure
2. **Participation Coefficient** — most directly useful, requires `python-louvain`
3. **Temporal burst** — uses existing `added_at` data, no new deps
4. **OddBall** — moderate effort, good open-source implementation available
5. **FRAUDAR / EigenSpokes** — lower priority, heavy deps, use `ugfraud` package

---

## Key Caveat for All Methods

Structure alone cannot distinguish:
- Legitimate cross-appeal content (broad science channel that bridges physics, history, engineering)
- Viral slop that happens to spread everywhere

All graph signals are **candidates** that reduce the space. Combine with:
- Existing `video_ratings` as trust anchors (7+ = trusted, 1-2 = anti-trust)
- User feedback (`feed_feedback`) as additional labels
- The `spam_mass` approach is the most reliable because it directly contrasts global popularity
  vs. taste-personalized popularity — the gap is the slop signal.

