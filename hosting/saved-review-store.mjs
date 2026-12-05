import { randomUUID } from "node:crypto";
import pg from "pg";

const meta = "r.id, r.story, r.draft_hash AS \"draftHash\", r.saved_at AS \"savedAt\", r.expires_at AS \"expiresAt\"";
const owner = "r.owner_subject=$3";
const visible = `r.scope=$1 AND r.id=$2 AND r.expires_at>CURRENT_TIMESTAMP
  AND (${owner} OR ($4::text IS NOT NULL AND EXISTS (
    SELECT 1 FROM saved_review_grants g WHERE g.scope=r.scope AND g.review_id=r.id AND g.subject=$3 AND g.axis=$4)))`;
const ownerOnly = "scope=$1 AND id=$2 AND owner_subject=$3 AND expires_at>CURRENT_TIMESTAMP";

export function openSavedReviewStore({database,scope,retentionDays}) {
  const pool = new pg.Pool({connectionString:database, max:4, connectionTimeoutMillis:3000, query_timeout:5000});
  pool.on("error",()=>console.error("Private editorial history database connection interrupted."));

  async function prune() {
    await pool.query("DELETE FROM saved_reviews WHERE scope=$1 AND expires_at<=CURRENT_TIMESTAMP", [scope]);
    await pool.query("DELETE FROM saved_review_receipts WHERE scope=$1 AND expires_at<=CURRENT_TIMESTAMP", [scope]);
  }
  const timer = setInterval(()=>prune().catch(()=>console.error("Private editorial history cleanup could not finish.")), 60_000);
  timer.unref();

  return {
    async ready() {
      for (const table of ["saved_reviews","saved_review_grants","saved_review_receipts"]) {
        await pool.query("SELECT 1 FROM "+table+" LIMIT 0");
      }
      return true;
    },
    prune,
    async close() { clearInterval(timer); await pool.end(); },
    async save({id,receiptExpiry,subject,story,draftHash,input,review}) {
      const db = await pool.connect();
      try {
        await db.query("BEGIN");
        const used = await db.query(`INSERT INTO saved_review_receipts(scope,id,expires_at)
          VALUES($1,$2,to_timestamp($3)) ON CONFLICT DO NOTHING RETURNING id`, [scope,id,receiptExpiry]);
        let record;
        if (used.rowCount) {
          const write = await db.query(`INSERT INTO saved_reviews(scope,id,owner_subject,story,draft_hash,input,review,expires_at)
            VALUES($1,$2,$3,$4,$5,$6,$7,CURRENT_TIMESTAMP+$8::int*INTERVAL '1 day')
            RETURNING id,saved_at AS "savedAt",expires_at AS "expiresAt"`,
            [scope,id,subject,story,draftHash,input,review,retentionDays]);
          record={...write.rows[0],created:true};
        } else {
          const existing=await db.query(`SELECT id,saved_at AS "savedAt",expires_at AS "expiresAt" FROM saved_reviews
            WHERE ${ownerOnly} AND story=$4::jsonb AND draft_hash=$5 AND input=$6::jsonb AND review=$7::jsonb`,
            [scope,id,subject,story,draftHash,input,review]);
          if (existing.rowCount) record={...existing.rows[0],created:false};
        }
        await db.query("COMMIT");
        return record;
      } catch (error) {
        await db.query("ROLLBACK").catch(()=>{});
        throw error;
      } finally { db.release(); }
    },
    async access(id,subject,axis) {
      const {rows} = await pool.query(`SELECT ${meta}, (${owner}) AS owner FROM saved_reviews r WHERE ${visible}`,
        [scope,id,subject,axis]);
      return rows[0];
    },
    async list(subject,cursor,limit) {
      const {rows}=await pool.query(`SELECT ${meta} FROM saved_reviews r WHERE r.scope=$1
        AND r.owner_subject=$2 AND r.expires_at>CURRENT_TIMESTAMP
        AND ($3::timestamptz IS NULL OR (r.saved_at,r.id)<($3,$4::uuid))
        ORDER BY r.saved_at DESC,r.id DESC LIMIT $5`,[scope,subject,cursor?.time??null,cursor?.id??null,limit]);
      return rows;
    },
    async full(id,subject) {
      const {rows}=await pool.query(`SELECT ${meta},r.input,r.review,COALESCE((SELECT jsonb_agg(
        jsonb_build_object('id',g.id,'email',g.email,'axis',g.axis) ORDER BY g.email,g.axis)
        FROM saved_review_grants g WHERE g.scope=r.scope AND g.review_id=r.id),'[]'::jsonb) AS grants
        FROM saved_reviews r WHERE ${ownerOnly}`,[scope,id,subject]);
      return rows[0];
    },
    async preview(id,subject) {
      const {rows}=await pool.query(`SELECT left(input->>'draft',100) AS preview FROM saved_reviews WHERE ${ownerOnly}`,
        [scope,id,subject]);
      return rows[0]?.preview;
    },
    async finding(id,subject,axis) {
      const {rows}=await pool.query(`SELECT r.id,r.saved_at AS "savedAt",r.expires_at AS "expiresAt",
        (${owner}) AS owner, row.value AS finding FROM saved_reviews r
        CROSS JOIN LATERAL jsonb_array_elements(r.review->'profile') AS row(value)
        WHERE ${visible} AND row.value->>'id'=$4`,[scope,id,subject,axis]);
      return rows[0];
    },
    async grant(id,ownerSubject,recipient,email,axis) {
      const {rows}=await pool.query(`INSERT INTO saved_review_grants(scope,review_id,id,subject,email,axis)
        SELECT scope,id,$4,$5,$6,$7 FROM saved_reviews WHERE ${ownerOnly}
        ON CONFLICT(scope,review_id,subject,axis) DO UPDATE SET email=EXCLUDED.email RETURNING id,email,axis`,
        [scope,id,ownerSubject,randomUUID(),recipient,email,axis]);
      return rows[0];
    },
    async revoke(id,ownerSubject,grantId) {
      const {rowCount}=await pool.query(`DELETE FROM saved_review_grants g USING saved_reviews r
        WHERE r.scope=$1 AND r.id=$2 AND r.owner_subject=$3 AND r.expires_at>CURRENT_TIMESTAMP
        AND g.scope=r.scope AND g.review_id=r.id AND g.id=$4`,[scope,id,ownerSubject,grantId]);
      return rowCount>0;
    },
    async erase(id,ownerSubject) {
      const {rowCount}=await pool.query(`DELETE FROM saved_reviews WHERE ${ownerOnly}`,[scope,id,ownerSubject]);
      return rowCount>0;
    }
  };
}
