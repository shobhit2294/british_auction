# Requirement coverage

| Assignment requirement | Implementation |
|---|---|
| RFQ name / reference | Create form, `rfqs.reference` unique |
| Start, close, forced close | ISO timestamps stored as PostgreSQL TIMESTAMPTZ |
| Pickup / service date | Create form + PostgreSQL column |
| British Auction option | All newly created RFQs are British Auctions in this simplified app |
| X-minute trigger window | Configurable `trigger_window_minutes` |
| Y-minute extension duration | Configurable `extension_minutes` |
| Any bid trigger | `ANY_BID` engine branch |
| Any supplier ranking change | `ANY_RANK_CHANGE` compares ordering |
| Lowest supplier rank change | `L1_CHANGE` compares L1 supplier keys |
| Enforce forced close cap | Python `min(current+Y, forced)` and PostgreSQL CHECK |
| Quote charges | freight/origin/destination (integer cents) |
| Carrier, transit, quote validity | Quote form and `bids` table |
| Auction list lowest / close / force / status | React table + GET /api/rfqs |
| Details sorted supplier rank | React L1, L2 ... table + GET /api/rfqs/:id |
| History of bids and extensions with reasons | `events` table and details timeline |
| HLD | `docs/HLD.md` |
| Database schema | `db/schema.sql` |
| Backend and frontend code | `backend/`, `python/`, `frontend/` |

Note: the assignment does not specify authentication, bidding currency, notification delivery or supplier access policies. This demo assumes authenticated access is out of scope and displays numeric prices without a chosen currency symbol.
