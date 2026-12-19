# gwmj

廣東牌同大陸牌計分。預設只存在呢部手機。開場揀「廣東牌」或「大陸牌」。舊紀錄冇玩法欄，當廣東牌。

如果 Vercel 設咗 `DATABASE_URL`，就可以開共享房：一個人開房，另外三位入同一個房號，四人各自部手機都會見到同一場紀錄。未設 `DATABASE_URL` 時，單機計分照用，畫面會話同步未開通。

## 共享房

1. 喺新嘅 Neon 專案用 **direct** connection（網址唔包含 `-pooler`）行 [`schema.sql`](schema.sql)。唔好對住其他資料庫行。已經有 `rooms` 表嘅資料庫，改房號格式要另外行 [`migrate-room-code.sql`](migrate-room-code.sql)，四位數字同舊六位房號都可以留低。新開嘅房號係四位數字，包括前面嘅 0。
2. Vercel 環境變數 `DATABASE_URL` 用 Neon **pooled** connection string（網址包含 `-pooler`）。瀏覽器唔會見到呢條字串。
3. 部署之後，開場撳「開共享房」，或者入房號。連結係 `/?room=房號`。
