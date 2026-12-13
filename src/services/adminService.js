// Administrator panel API. The browser only ever holds a short-lived admin session token issued
// by the admin-users Edge Function after a server-side password check; it never sees a
// service-role key and never queries the user tables directly.
const SUPABASE_URL = process.env.REACT_APP_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.REACT_APP_SUPABASE_ANON_KEY;

async function callAdmin(body, token, endpoint = "admin-users") {
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/${endpoint}`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        "Content-Type": "application/json",
        ...(token ? { "x-admin-token": token } : {}),
      },
      body: JSON.stringify(body),
    });
  } catch {
    const error = new Error("Could not reach the server. Check your connection and try again.");
    error.status = 0;
    throw error;
  }

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok) {
    const error = new Error(payload?.error || `Request failed (${res.status}).`);
    error.status = res.status;
    error.body = payload;
    throw error;
  }
  return payload;
}

const adminService = {
  outreach: (token, action, input = {}) => callAdmin({ ...input, action }, token, "outreach"),
  login: (username, password) => callAdmin({ action: "login", username, password }),
  listUsers: (token, { q = "", limit } = {}) => callAdmin({ action: "list", q, ...(limit ? { limit } : {}) }, token),
  deleteUser: (token, { userId, confirmEmail }) => callAdmin({ action: "delete", userId, confirmEmail }, token),
  getAvailability: (token) => callAdmin({ action: "get-availability" }, token),
  setAvailability: (token, { enterAppEnabled, brokerageConnectionEnabled }) =>
    callAdmin({ action: "set-availability", enterAppEnabled, brokerageConnectionEnabled }, token),
};

export default adminService;
