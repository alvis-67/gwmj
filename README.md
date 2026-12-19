# gwmj

廣東牌同大陸牌計分。預設只存在呢部手機。開場揀「廣東牌」或「大陸牌」。舊紀錄冇玩法欄，當廣東牌。廣東牌記一手可以揀自摸、出銃或者包自摸；包自摸係出銃者一人畀三份自摸錢。

每位玩家可以即場影相做頭像。開咗鏡頭就直接影；開唔到就用相機或相簿。頭像會跟住呢場紀錄，共享房入面其他手機都會見到。撳「即時賽果」可以全畫面睇四位而家嘅輸贏。

每位玩家可以儲低自己嘅個人 PayMe PayLink。結算時，「建議過數」會顯示金額；收款人有 PayLink 就可以撳「用 PayMe 畀」，金額要自己喺 PayMe 入。網站唔會代你過數。冇 PayLink 都照樣結算。改名會保留 PayLink，換人唔會將舊人嘅 PayLink 畀新人。

如果 Vercel 設咗 `DATABASE_URL`，就可以開共享房：一個人開房，另外三位入同一個房號，四人各自部手機都會見到同一場紀錄。未設 `DATABASE_URL` 時，單機計分照用，畫面會話同步未開通。

## 共享房

1. 喺新嘅 Neon 專案用 **direct** connection（網址唔包含 `-pooler`）行 [`schema.sql`](schema.sql)。唔好對住其他資料庫行。已經有 `rooms` 表嘅資料庫，改房號格式要另外行 [`migrate-room-code.sql`](migrate-room-code.sql)，四位數字同舊六位房號都可以留低。新開嘅房號係四位數字，包括前面嘅 0。
2. Vercel 環境變數 `DATABASE_URL` 用 Neon **pooled** connection string（網址包含 `-pooler`）。瀏覽器唔會見到呢條字串。
3. 部署之後，開場撳「開共享房」，或者入房號。連結係 `/?room=房號`。
