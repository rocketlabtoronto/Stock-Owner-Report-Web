const SUPABASE_URL = process.env.REACT_APP_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.REACT_APP_SUPABASE_ANON_KEY;

const headers = {
  apikey: SUPABASE_ANON_KEY,
  Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
  "Content-Type": "application/json",
  "Accept-Profile": "dashboard",
  "Content-Profile": "dashboard",
};

const buildFilterQuery = (filter = {}) => {
  const params = Object.entries(filter)
    .map(([key, value]) => `${key}=eq.${encodeURIComponent(value)}`)
    .join("&");
  return params ? `?${params}` : "";
};

const buildEdgeRequest = ({ method = "GET", body } = {}) => ({
  method,
  headers,
  ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
});

const readErrorText = async (res) => {
  try {
    return await res.text();
  } catch {
    return "";
  }
};

const readErrorBody = async (res) => {
  try {
    return await res.json();
  } catch {
    const text = await readErrorText(res);
    return text ? { error: text } : null;
  }
};

const fetchJson = async (url, config, errorPrefix) => {
  const res = await fetch(url, config);
  if (!res.ok) throw new Error(`${errorPrefix}: ${res.status}`);
  return res.json();
};

const supabaseService = {
  async getFinancials(filter = {}) {
    return fetchJson(
      `${SUPABASE_URL}/rest/v1/latest_financials${buildFilterQuery(filter)}`,
      { method: "GET", headers },
      "Supabase error"
    );
  },

  async getFinancialHistory({ ticker, exchange, tag, periodType }, signal) {
    const filter = buildFilterQuery({ ticker, exchange, tag });
    const snapshot = ["Assets", "Liabilities", "Equity", "CashAndEquivalents"].includes(tag);
    const period = periodType || (snapshot ? "all" : "annual");
    const periodFilter = period === "all"
      ? snapshot ? "&period_type=neq.ttm" : ""
      : `&period_type=eq.${encodeURIComponent(period)}`;
    const url = `${SUPABASE_URL}/rest/v1/financials${filter}&select=fy_end_date,value::text,unit,period_type,value_check,included_in_bulk_download&fy_end_date=not.is.null${periodFilter}&order=fy_end_date.asc,published_at.desc.nullslast,id.desc`;
    const rows = [];
    const limit = 500;
    for (let offset = 0; ; offset += limit) {
      const page = await fetchJson(`${url}&limit=${limit}&offset=${offset}`, { headers, signal }, "Supabase history error");
      rows.push(...page);
      if (page.length < limit) return rows;
    }
  },

  async getStockPrices({ symbol, exchange }) {
    const exchangeFilter = exchange ? `&exchange=eq.${encodeURIComponent(exchange)}` : "";
    return fetchJson(
      `${SUPABASE_URL}/rest/v1/stock_prices?symbol=eq.${encodeURIComponent(
        symbol
      )}${exchangeFilter}&order=latest_day.desc,inserted_at.desc`,
      { method: "GET", headers },
      "Supabase error"
    );
  },

  async getSnapTradeLoginLink(userId, userSecret, redirectURI, options = {}) {
    const broker = options?.broker;
    if (!broker) {
      throw new Error(
        `SnapTrade broker slug missing or not allowlisted (requested: ${options?.broker || "none"}).`
      );
    }
    const res = await fetch(
      `${SUPABASE_URL}/functions/v1/login-user`,
      buildEdgeRequest({
        method: "POST",
        body: {
        userId,
        userSecret,
        redirectURI,
        connectionPortalVersion: options?.connectionPortalVersion || "v4",
          broker,
        },
      })
    );
    if (!res.ok) {
      const bodyText = await readErrorText(res);
      throw new Error(
        `SnapTrade login link error: ${res.status}${bodyText ? ` - ${bodyText}` : ""}`
      );
    }
    return res.json();
  },

  async registerUser(userId) {
    const res = await fetch(
      `${SUPABASE_URL}/functions/v1/snaptrade-register-user-v2`,
      buildEdgeRequest({ method: "POST", body: { userId } })
    );
    if (!res.ok) {
      const errorBody = await readErrorBody(res);
      const message =
        errorBody?.error || `SnapTrade register user error: ${res.status} ${res.statusText}`;
      const err = new Error(message);
      err.status = res.status;
      err.body = errorBody;
      throw err;
    }
    return res.json();
  },

};

export default supabaseService;
