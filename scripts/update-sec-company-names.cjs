const https = require("node:https");
const fs = require("node:fs");
const path = require("node:path");

const request = https.get(
  "https://www.sec.gov/files/company_tickers_exchange.json",
  { headers: { "User-Agent": "Stock Owner Report howard@stockownerreport.com" } },
  (response) => {
    if (response.statusCode !== 200) {
      console.error(`SEC company directory request failed: ${response.statusCode}`);
      process.exitCode = 1;
      response.resume();
      return;
    }
    let body = "";
    response.setEncoding("utf8");
    response.on("data", (chunk) => {
      body += chunk;
    });
    response.on("end", () => {
      try {
        const directory = JSON.parse(body);
        const fields = directory.fields;
        const indexes = ["name", "ticker", "exchange"].map((field) => fields.indexOf(field));
        if (indexes.some((index) => index < 0) || !Array.isArray(directory.data)) {
          throw new Error("Unexpected SEC directory format");
        }
        const names = {};
        for (const row of directory.data) {
          const [name, ticker, exchange] = indexes.map((index) => row[index]);
          const market = String(exchange).toUpperCase();
          if (["NASDAQ", "NYSE"].includes(market) && name && ticker) {
            names[`${market}:${String(ticker).toUpperCase()}`] = name;
          }
        }
        if (Object.keys(names).length === 0)
          throw new Error("SEC directory has no supported entries");
        fs.writeFileSync(
          path.join(__dirname, "..", "src", "assets", "sec-company-names.json"),
          `${JSON.stringify(names)}\n`
        );
        console.log(`Updated ${Object.keys(names).length} issuer names.`);
      } catch (error) {
        console.error("Could not update SEC company directory:", error.message);
        process.exitCode = 1;
      }
    });
  }
);
request.on("error", (error) => {
  console.error("Could not download SEC company directory:", error.message);
  process.exitCode = 1;
});
