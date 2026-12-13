import { useCallback, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import {
  Alert,
  Box,
  Button,
  Chip,
  Collapse,
  LinearProgress,
  Paper,
  Tab,
  Tabs,
  ThemeProvider,
  Typography,
} from "@mui/material";
import CampaignOutlined from "@mui/icons-material/CampaignOutlined";
import ChevronRight from "@mui/icons-material/ChevronRight";
import ExpandLess from "@mui/icons-material/ExpandLess";
import PauseCircleOutline from "@mui/icons-material/PauseCircleOutline";
import adminService from "services/adminService";
import {
  Outreach,
  activeGroups,
  dateLabel,
  Hint,
  row,
  theme,
  useOutreach,
  SourceLink,
} from "./common";
import Templates from "./Templates";
import Scheduling from "./Scheduling";
import Contacts from "./Contacts";
import Exploration from "./Exploration";

const sections = [
  ["Email Templates", Templates],
  ["Scheduling", Scheduling],
  ["Contacts", Contacts],
  ["Exploration", Exploration],
];

function SetupHelp() {
  const { data } = useOutreach();
  const project = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(
    process.env.REACT_APP_SUPABASE_URL || ""
  )?.[1];
  const secrets = project
    ? "https://supabase.com/dashboard/project/" + project + "/functions/secrets"
    : "https://supabase.com/dashboard";
  return (
    <Box component="details" sx={{ mt: 1.25, fontSize: "0.875rem", overflowWrap: "anywhere" }}>
      <Box component="summary" sx={{ cursor: "pointer", fontWeight: 600, color: "primary.main" }}>
        How to connect HubSpot and hosted AI
      </Box>
      <Box sx={{ display: "grid", gap: 1, mt: 1, maxWidth: "90ch" }}>
        <Hint>
          Save keys only in <SourceLink url={secrets}>Supabase Edge Function Secrets</SourceLink>{" "}
          for {data.environment || "this environment"}. Never put them in an email or chat.
        </Hint>
        <Hint>
          <strong>HubSpot.</strong> In Development → Keys → Service keys, create a key with{" "}
          <code>crm.objects.contacts.read</code> and <code>crm.schemas.contacts.read</code>. Save it
          as <code>OUTREACH_HUBSPOT_TOKEN</code>. The next CRM check can copy contacts into this
          environment. Use Contacts → Sync HubSpot to check the connection. Only add contact write
          access for approved imports after reviewing other automations.
        </Hint>
        <Hint>
          <strong>Hosted drafting.</strong> Create an{" "}
          <SourceLink url="https://platform.openai.com/api-keys">OpenAI project key</SourceLink>{" "}
          with Responses access and save it as <code>OUTREACH_OPENAI_KEY</code>. In Exploration →
          Edit limits, enter approved Daily USD, Monthly USD and Tokens / day limits. Save limits
          and refresh. Local Codex research uses the signed-in computer and works without this key.
        </Hint>
        {!data.live && (
          <Hint>
            Leave Outlook sending off while reviewing. Neither key enables email delivery.
          </Hint>
        )}
      </Box>
    </Box>
  );
}

function Health() {
  const { data, save, busy, reload } = useOutreach();
  const { health, forecasts, lastRuns, paused } = data;
  const latest = Object.values(lastRuns || {})
    .filter(Boolean)
    .sort()
    .at(-1);
  const next = activeGroups
    .filter((g) => data.schedules[g]?.enabled)
    .flatMap((g) => forecasts[g]?.runs || [])
    .sort()[0];
  return (
    <Box sx={{ px: { xs: 2, sm: 3 }, pb: 2 }}>
      <Box sx={{ ...row, justifyContent: "space-between" }}>
        <Box sx={row}>
          <Chip label={data.environment || "Unknown environment"} variant="outlined" />
          <Chip color={data.live ? "error" : "default"} label={data.live ? "Live" : "Dry run"} />
          {paused && <Chip color="warning" label="All paused" />}
          <Hint>
            Last run {dateLabel(latest)} · Next {paused ? "paused" : dateLabel(next)}
          </Hint>
        </Box>
        <Box sx={row}>
          <Button onClick={reload} disabled={busy}>
            Refresh outreach
          </Button>
          <Button
            variant="outlined"
            color={paused ? "primary" : "error"}
            disabled={busy}
            startIcon={paused ? undefined : <PauseCircleOutline />}
            onClick={() => {
              if (!paused || window.confirm("Resume all enabled schedules and research agents?")) {
                save(
                  "pause",
                  { paused: !paused },
                  paused ? "Enabled schedules and agents resumed." : "All outreach paused."
                );
              }
            }}
          >
            {paused ? "Resume all" : "Pause all"}
          </Button>
        </Box>
      </Box>
      <Box role="group" aria-label="Integration status" sx={{ ...row, mt: 1.5, columnGap: 2.5 }}>
        {[
          ["HubSpot", health?.hubspot],
          ["Outlook", health?.outlook],
          ["Local Codex research", data.runner?.status],
          ["Hosted AI drafting", health?.ai],
        ].map(([name, state]) => (
          <Typography
            key={name}
            variant="body2"
            color="text.secondary"
            sx={{ overflowWrap: "anywhere" }}
          >
            <strong>{name}</strong> · {state || "Unknown"}
          </Typography>
        ))}
      </Box>
      {!data.live && (
        <Typography component="div" variant="caption" color="text.secondary" sx={{ mt: 1 }}>
          Dry run prevents Outlook from sending email. CRM writes are{" "}
          {data.writes ? "enabled" : "disabled"}.
        </Typography>
      )}
      {(health?.hubspot?.includes("OUTREACH_HUBSPOT_TOKEN") || data.aiReason) && <SetupHelp />}
    </Box>
  );
}

export default function OutreachPanel({ token, onExpired }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState(0);
  const [visited, setVisited] = useState([0]);
  const [data, setData] = useState(null);
  const [notice, setNotice] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const serial = useRef(0);
  const mutation = useRef(false);
  const errorRef = useRef();
  const error = useCallback((message) => setNotice({ severity: "error", message }), []);
  const request = useCallback(
    async (action, input) => {
      try {
        return await adminService.outreach(token, action, input);
      } catch (e) {
        if (e.status === 401) onExpired(e.message);
        else error(e.message || "Could not finish this operation. Please try again.");
        return null;
      }
    },
    [token, onExpired, error]
  );

  const reload = useCallback(async () => {
    const ticket = ++serial.current;
    setLoading(true);
    const result = await request("dashboard");
    if (ticket !== serial.current) return;
    if (result) {
      setData(result);
      setNotice(null);
    }
    setLoading(false);
  }, [request]);

  const save = useCallback(
    async (action, input, message) => {
      if (mutation.current) return false;
      mutation.current = true;
      setBusy(true);
      setNotice(null);
      try {
        if (!(await request(action, input))) return false;
        await reload();
        setNotice((n) => (n?.severity === "error" ? n : { severity: "success", message }));
        return true;
      } finally {
        mutation.current = false;
        setBusy(false);
      }
    },
    [request, reload]
  );

  useEffect(() => {
    if (open) reload();
  }, [open, reload]);

  useEffect(() => {
    if (notice?.severity === "error") errorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [notice]);

  const changeTab = (next, id) => {
    setTab(next);
    setVisited((old) => (old.includes(next) ? old : [...old, next]));
    if (id)
      requestAnimationFrame(() => {
        const target = document.getElementById(id);
        target?.focus();
        target?.scrollIntoView?.({ block: "center" });
      });
  };

  return (
    <ThemeProvider theme={theme}>
      <Paper
        component="section"
        variant="outlined"
        aria-labelledby="outreach-title"
        sx={{ mb: 3, overflowWrap: "anywhere", borderTop: "3px solid #1a3a5c" }}
      >
        <Box sx={{ ...row, justifyContent: "space-between", p: { xs: 2, sm: 3 } }}>
          <Box sx={{ ...row, flex: "1 1 265px" }}>
            <Box
              sx={{
                display: { xs: "none", sm: "grid" },
                placeItems: "center",
                width: 42,
                height: 42,
                bgcolor: "#edf4f8",
                color: "primary.main",
                borderRadius: 1,
              }}
            >
              <CampaignOutlined />
            </Box>
            <Box sx={{ flex: 1 }}>
              <Typography component="h2" variant="h6" id="outreach-title" fontWeight={650}>
                Outreach
              </Typography>
              <Hint>Speaking opportunities, advisory partnerships and investors</Hint>
            </Box>
          </Box>
          <Button
            variant={open ? "text" : "contained"}
            endIcon={open ? <ExpandLess /> : <ChevronRight />}
            aria-expanded={open}
            aria-controls="outreach-content"
            onClick={() => setOpen(!open)}
          >
            {open ? "Close outreach" : "Open outreach"}
          </Button>
        </Box>
        <Collapse in={open} id="outreach-content" timeout={0}>
          {(loading || busy) && <LinearProgress aria-label="Updating outreach" />}
          <Outreach.Provider
            value={{ data, request, save, error, busy, reload, changeTab, notice }}
          >
            {data && <Health />}
            {notice && (
              <Alert
                sx={{ mx: 2, mb: 2 }}
                ref={errorRef}
                severity={notice.severity}
                onClose={() => setNotice(null)}
                action={!data ? <Button onClick={reload}>Try again</Button> : undefined}
              >
                {notice.message}
              </Alert>
            )}
            {data && (
              <>
                <Tabs
                  aria-label="Outreach tools"
                  value={tab}
                  onChange={(_, next) => changeTab(next)}
                  sx={{
                    borderBlock: "1px solid #d6dfe8",
                    bgcolor: "background.default",
                    "& .MuiTabs-flexContainer": {
                      display: { xs: "grid", sm: "flex" },
                      gridTemplateColumns: "1fr 1fr",
                    },
                    "& .MuiTabs-indicator": { display: "none" },
                    "& .Mui-selected": {
                      backgroundColor: "#e7eef5",
                      boxShadow: "inset 0 -3px #1a3a5c",
                    },
                  }}
                >
                  {sections.map(([title], i) => (
                    <Tab
                      key={title}
                      label={title}
                      id={"outreach-tab-" + i}
                      aria-controls={"outreach-panel-" + i}
                    />
                  ))}
                </Tabs>
                {sections.map(([title, Content], i) => (
                  <Box
                    key={title}
                    role="tabpanel"
                    hidden={tab !== i}
                    id={"outreach-panel-" + i}
                    aria-labelledby={"outreach-tab-" + i}
                    sx={{ p: { xs: 1.75, sm: 3 } }}
                  >
                    {visited.includes(i) && <Content active={open && tab === i} />}
                  </Box>
                ))}
              </>
            )}
          </Outreach.Provider>
        </Collapse>
      </Paper>
    </ThemeProvider>
  );
}
OutreachPanel.propTypes = {
  token: PropTypes.string.isRequired,
  onExpired: PropTypes.func.isRequired,
};
