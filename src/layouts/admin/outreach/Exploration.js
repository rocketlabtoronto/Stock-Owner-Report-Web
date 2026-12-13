import { useState } from "react";
import PropTypes from "prop-types";
import {
  Alert,
  Box,
  Button,
  Chip,
  Collapse,
  Divider,
  FormControlLabel,
  Switch,
  Typography,
} from "@mui/material";
import {
  activeGroups,
  card,
  dateLabel,
  Field,
  grid,
  groups,
  Hint,
  human,
  money,
  row,
  SourceLink,
  useOutreach,
} from "./common";

const profiles = {
  talks:
    "Find programming chairs and event hosts at investment clubs, conferences and webinars. Check speaker pages for audience and organizer roles.",
  ria: "Find advisory firm owners and partnership leads. Check firm websites for decision-making roles and a fit with SOR.",
  investors:
    "Find angels and early-stage fintech investors. Check their published thesis, investment stage and portfolio.",
};
const frequencies = {
  daily: "Daily",
  hourly: "Hourly",
  times: "Selected times",
  continuous: "Continuous",
  custom: "Custom interval",
};
const limits = {
  daily: "Daily USD",
  monthly: "Monthly USD",
  searches: "Searches / day",
  tokens: "Tokens / day",
  candidates: "Candidates / day",
  minutes: "Minutes / day",
};

function Budget() {
  const { data, save, busy } = useOutreach();
  const [editing, setEditing] = useState(false);
  const [changes, setChanges] = useState({});
  const b = data.budget;
  const budget = { ...b, ...changes };
  return (
    <Box sx={{ ...card, mb: 2, bgcolor: "background.default" }}>
      <Box sx={{ ...row, justifyContent: "space-between" }}>
        <Typography variant="subtitle1" component="h3">
          Shared research and AI budget
        </Typography>
        <Button variant="outlined" onClick={() => setEditing(!editing)} aria-expanded={editing}>
          {editing ? "Close budget" : "Edit limits"}
        </Button>
      </Box>
      <Box sx={{ ...grid(3), my: 1.25 }}>
        {[
          ["Today", b.today, b.daily],
          ["This month", b.month, b.monthly],
        ].map(([label, spent, cap]) => (
          <Box key={label}>
            <Typography component="div" variant="subtitle2">
              {label} · {money(spent)} of {money(cap)}
            </Typography>
            <Hint>{money(Math.max(0, cap - spent))} remaining</Hint>
          </Box>
        ))}
        <Box>
          <Typography component="div" variant="subtitle2">
            Est. per approved contact · {money(b.costPerApproval)}
          </Typography>
          <Hint>Includes drafting · {b.model || "No model configured"}</Hint>
        </Box>
      </Box>
      <Hint>
        {Object.keys(limits)
          .slice(2)
          .map((k) => (b[k + "Used"] ?? 0) + "/" + b[k] + " " + k)
          .join(" · ")}{" "}
        today (UTC)
      </Hint>
      {data.aiReason && (
        <Alert severity="info" sx={{ mt: 1.5 }}>
          Hosted AI paused. {data.aiReason}
        </Alert>
      )}
      <Collapse in={editing}>
        <Box sx={{ ...grid(3), mt: 3 }}>
          {Object.entries(limits).map(([k, label]) => (
            <Field
              key={k}
              label={label}
              type="number"
              min={0}
              step={label.includes("USD") ? 0.01 : 1}
              value={budget[k]}
              onChange={(v) => setChanges({ ...changes, [k]: v })}
            />
          ))}
        </Box>
        <Box mt={2}>
          <Hint>
            Zero blocks the corresponding use. New reservations must fit all shared and agent
            limits. Hosted calls can include web search fees. Email scheduling uses no AI budget.
          </Hint>
        </Box>
        <Button
          variant="contained"
          sx={{ mt: 1.5 }}
          disabled={busy || !Object.keys(changes).length}
          onClick={async () => {
            if (await save("budget", { budget }, "Budget limits saved.")) {
              setChanges({});
              setEditing(false);
            }
          }}
        >
          Save limits
        </Button>
      </Collapse>
    </Box>
  );
}

function runsPerDay(a) {
  if (a.frequency === "daily") return 1;
  if (a.frequency === "times")
    return new Set(
      a.times
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
    ).size;
  const minute = (value) => {
    const [hour, min] = value.split(":");
    return Number(hour) * 60 + Number(min);
  };
  const windowMinutes = (minute(a.end) - minute(a.start) + 1440) % 1440 || 1440;
  const interval = { hourly: 60, continuous: 15, custom: a.intervalMinutes }[a.frequency];
  return interval > 0 ? Math.ceil(windowMinutes / interval) : "—";
}

function AgentSettings({ group, close }) {
  const { data, busy, save } = useOutreach();
  const [edits, setEdits] = useState({});
  const a = { ...data.agents[group], ...edits };
  const patch = (update) => setEdits((previous) => ({ ...previous, ...update }));
  const field = (key, label, type = "text", props = {}) => (
    <Field
      label={label}
      type={type}
      value={a[key]}
      onChange={(v) => patch({ [key]: v })}
      {...props}
    />
  );
  const numeric = (key, label, min = 0, step = 1) => field(key, label, "number", { min, step });
  const lowCost = () => patch({ frequency: "daily", maxMinutes: 10, maxCandidates: 5 });
  const quota = data.schedules[group].limit;
  const saveAgent = async () => {
    if (
      await save(
        "agent",
        { group, command: "save", agent: a },
        groups[group] + " research settings saved."
      )
    )
      close();
  };
  return (
    <Box sx={{ ...card, mt: 2 }}>
      <Box sx={{ ...row, justifyContent: "space-between", mb: 2.5 }}>
        <Typography component="h4" variant="subtitle1">
          {groups[group]} research settings
        </Typography>
        <Button variant="outlined" onClick={lowCost}>
          Low-cost preset
        </Button>
      </Box>
      <Box sx={grid(3)}>
        {field("geography", "Geography")}
        {field("method", "Research method", "text", {
          options: { hosted: "Hosted API", local: "Local Codex" },
        })}
        {field("timezone", "Time zone")}
        {field("roles", "Target roles", "text", { multiline: true, minRows: 2 })}
        {field("sources", "Professional sources", "text", { multiline: true, minRows: 2 })}
        {field("exclusions", "Exclusions", "text", { multiline: true, minRows: 2 })}
        {field("frequency", "Frequency", "text", { options: frequencies })}
        {field("start", "Active from", "time")}
        {field("end", "Active until", "time")}
        {a.frequency === "times" &&
          field("times", "Local times (comma separated)", "text", { placeholder: "10:00,14:00" })}
        {a.frequency === "custom" && numeric("intervalMinutes", "Interval in minutes", 1)}
        {a.frequency === "continuous" && numeric("days", "Supply in days", 1)}
        {a.frequency === "continuous" && numeric("target", "Inventory override (0 = auto)")}
        {numeric("maxMinutes", "Minutes per run", 1)}
        {numeric("maxCandidates", "New candidates per run", 1)}
        {numeric("maxSearches", "Searches per run")}
        {numeric("maxTokens", "Token ceiling per run")}
        {numeric("maxUsd", "USD ceiling per run", 0, 0.01)}
      </Box>
      <Box mt={2}>
        <Hint>
          Up to {runsPerDay(a)} scheduled {runsPerDay(a) === 1 ? "run" : "runs"} per day. The
          low-cost preset checks once daily for up to 10 minutes and five new candidates. Review is
          required for every import. Runs can stop early for limits, exhausted sources or repeated
          empty searches.
        </Hint>
        {a.frequency === "continuous" && (
          <Box mt={1}>
            <Hint>
              Checks inventory every 15 minutes before searching. Target{" "}
              {a.target || Math.ceil((a.days * quota * 24) / data.schedules[group].hours)} contacts,
              including pending reviews. A daily limit of 12 introductions over three days needs 36
              contacts. With zero introductions, set a target or run manually.
            </Hint>
          </Box>
        )}
        {a.method === "hosted" && (
          <Box mt={1}>
            <Hint>
              Allow at least 131,000 tokens per hosted search for the initial reservation. Unused
              tokens are released after provider usage is confirmed.
            </Hint>
          </Box>
        )}
        {a.method === "local" && (
          <Alert severity="info" sx={{ mt: 1 }}>
            Uses your signed-in Codex plan on a trusted computer. Time, search and candidate limits
            apply. No hosted fallback or metered API charges. Runner {human(data.runner?.status)} ·
            Last seen {dateLabel(data.runner?.lastSeen)}
          </Alert>
        )}
      </Box>
      <Box sx={{ ...row, mt: 2 }}>
        <Button
          variant="contained"
          onClick={saveAgent}
          disabled={busy || !Object.keys(edits).length}
        >
          Save research settings
        </Button>
        <Button onClick={close}>Cancel</Button>
      </Box>
    </Box>
  );
}
AgentSettings.propTypes = { group: PropTypes.string.isRequired, close: PropTypes.func.isRequired };

function Agents() {
  const { data, save, busy } = useOutreach();
  const [selected, setSelected] = useState("");
  const toggle = (next) => {
    if (selected && !window.confirm("Discard any unsaved research settings?")) return;
    setSelected(selected === next ? "" : next);
  };
  const operate = (group, command) => {
    const current = data.agents[group];
    if (
      (command === "run" || (command === "save" && !current.enabled)) &&
      !window.confirm(
        groups[group] +
          " research uses " +
          (current.method === "local" ? "the owner’s Codex plan" : "the hosted research budget") +
          ". Proceed with saved limits?"
      )
    )
      return;
    const action = command === "save" ? { agent: { ...current, enabled: !current.enabled } } : {};
    save(
      "agent",
      { group, command, ...action },
      groups[group] +
        { run: " research requested.", save: " research switch saved.", stop: " stop requested." }[
          command
        ]
    );
  };
  return (
    <>
      <Typography variant="subtitle1" component="h3">
        Research agents
      </Typography>
      <Hint>
        Find prospects from public professional sources for review. Approval adds a contact to
        HubSpot. Sending always requires verification and a recorded outreach basis.
      </Hint>
      <Box sx={{ ...grid(3), mt: 1.5 }}>
        {activeGroups.map((g) => {
          const a = data.agents[g];
          return (
            <Box
              key={g}
              sx={{
                ...card,
                display: "flex",
                flexDirection: "column",
                gap: 1.25,
                borderTop: "3px solid " + (a.enabled ? "#006655" : "#b5c5d6"),
              }}
            >
              <Box sx={{ ...row, justifyContent: "space-between" }}>
                <Typography component="h4" variant="subtitle1">
                  {groups[g]}
                </Typography>
                <FormControlLabel
                  sx={{ m: 0 }}
                  label={a.enabled ? "On" : "Off"}
                  control={
                    <Switch
                      color="secondary"
                      checked={a.enabled}
                      disabled={busy}
                      inputProps={{ "aria-label": "Enable " + groups[g] + " research" }}
                      onChange={() => operate(g, "save")}
                    />
                  }
                />
              </Box>
              <Box sx={{ flex: 1 }}>
                <Hint>{profiles[g]}</Hint>
              </Box>
              <Box sx={row}>
                <Chip
                  label={a.method === "local" ? "Local Codex" : "Hosted API"}
                  variant="outlined"
                />
                <Chip
                  label={a.running ? "Running" : frequencies[a.frequency]}
                  color={a.running ? "success" : "default"}
                />
              </Box>
              <Box>
                <Hint>Last · {dateLabel(a.lastRun, a.timezone)}</Hint>
                <Hint>Next · {data.paused ? "Paused" : dateLabel(a.nextRun, a.timezone)}</Hint>
                <Hint>
                  {a.elapsed || 0}s elapsed · {a.results || 0}{" "}
                  {a.results === 1 ? "result" : "results"} · {a.duplicates || 0}{" "}
                  {a.duplicates === 1 ? "duplicate" : "duplicates"} · Est. {money(a.spent)}
                </Hint>
                <Hint>
                  {a.inventory ?? "—"} ready · {a.maxRuns ?? runsPerDay(a)}{" "}
                  {(a.maxRuns ?? runsPerDay(a)) === 1 ? "run" : "runs"}/day max.
                </Hint>
                {a.reason && (
                  <Typography component="div" variant="caption" mt={0.75}>
                    Status · {human(a.reason)}
                  </Typography>
                )}
              </Box>
              <Box sx={{ ...row, gap: 0.5 }}>
                <Button variant="outlined" onClick={() => toggle(g)} aria-expanded={selected === g}>
                  Settings
                </Button>
                <Button
                  disabled={busy || data.paused || a.running || selected === g}
                  onClick={() => operate(g, "run")}
                >
                  Run once
                </Button>
                <Button
                  disabled={busy || !a.running}
                  color="error"
                  onClick={() => operate(g, "stop")}
                >
                  Stop
                </Button>
              </Box>
            </Box>
          );
        })}
      </Box>
      {selected && <AgentSettings key={selected} group={selected} close={() => setSelected("")} />}
      <Box mt={1.5}>
        <Hint>
          Local runner · {human(data.runner?.status)} · Last seen {dateLabel(data.runner?.lastSeen)}
          . Local research uses the owner’s plan and never switches to hosted billing.
        </Hint>
      </Box>
    </>
  );
}

function Candidate({ candidate }) {
  const { save, data, busy } = useOutreach();
  const [changes, setChanges] = useState({});
  const [editing, setEditing] = useState(false);
  const c = { ...candidate, ...changes };
  const act = async (command) => {
    if (
      command === "approve" &&
      !window.confirm(
        "Approve this public business contact for HubSpot? This does not authorize email."
      )
    )
      return;
    const ok = await save(
      "review",
      { id: c.id, command, ...(command === "edit" ? { candidate: c } : {}) },
      {
        edit: "Candidate saved.",
        reject: "Candidate rejected.",
        approve: "Approval recorded. Check import status.",
      }[command]
    );
    if (ok) {
      setChanges({});
      setEditing(false);
    }
  };
  return (
    <Box sx={{ ...card, mt: 1.5 }}>
      <Box sx={{ ...row, justifyContent: "space-between" }}>
        <Typography variant="subtitle1" component="h4">
          {c.firstName} {c.lastName} · {c.company}
        </Typography>
        <Box sx={row}>
          <Chip label={groups[c.group]} />
          <Chip label={human(c.status)} />
        </Box>
      </Box>
      {c.warning && (
        <Alert sx={{ my: 1 }} severity="warning">
          {c.warning}
        </Alert>
      )}
      {editing ? (
        <Box sx={{ ...grid(), my: 2.5 }}>
          {Object.entries({
            firstName: "First name",
            lastName: "Last name",
            title: "Role",
            company: "Company",
            email: "Public business email",
            source: "Source URL",
            fit: "Potential fit",
            evidence: "Evidence with exact email",
          }).map(([k, title]) => (
            <Field
              key={k}
              label={title}
              value={c[k]}
              onChange={(v) => setChanges({ ...changes, [k]: v })}
              multiline={k === "evidence" || k === "fit"}
            />
          ))}
        </Box>
      ) : (
        <>
          <Hint>
            {c.title} · {c.email} · {human(c.verification)}
          </Hint>
          <Typography variant="body2" my={1}>
            {c.fit}
          </Typography>
          <Hint>{c.evidence}</Hint>
          <Box sx={{ ...row, my: 1 }}>
            <SourceLink url={c.source}>View source</SourceLink>
            <Hint>Checked {dateLabel(c.checkedAt)}</Hint>
          </Box>
        </>
      )}
      {["pending", "failed"].includes(c.status) && (
        <Box sx={row}>
          {editing ? (
            <>
              <Button disabled={busy} variant="outlined" onClick={() => act("edit")}>
                Save candidate
              </Button>
              <Button
                onClick={() => {
                  setChanges({});
                  setEditing(false);
                }}
              >
                Cancel
              </Button>
            </>
          ) : (
            <>
              <Button
                disabled={busy || !data.writes || data.paused}
                variant="contained"
                onClick={() => act("approve")}
              >
                Approve for HubSpot
              </Button>
              <Button disabled={busy} onClick={() => setEditing(true)}>
                Edit
              </Button>
              <Button color="error" disabled={busy} onClick={() => act("reject")}>
                Reject
              </Button>
            </>
          )}
        </Box>
      )}
    </Box>
  );
}
Candidate.propTypes = { candidate: PropTypes.object.isRequired };
export default function Exploration() {
  const { data } = useOutreach();
  const [filter, setFilter] = useState("pending");
  const candidates = data.candidates.filter((c) => !filter || filter === c.status);
  return (
    <>
      <Budget />
      <Agents />
      <Divider sx={{ my: 3 }} />
      <Box sx={{ ...row, justifyContent: "space-between" }}>
        <Typography variant="subtitle1" component="h3">
          Review queue · {candidates.length}
        </Typography>
        <Field
          sx={{ maxWidth: 240 }}
          options={{
            pending: "Pending",
            importing: "Importing",
            approved: "Approved",
            failed: "Failed",
            rejected: "Rejected",
            "": "All candidates",
          }}
          value={filter}
          onChange={setFilter}
          label="Review status"
        />
      </Box>
      {(!data.writes || data.paused) && (
        <Hint>HubSpot approval requires CRM writes and a release of Pause all.</Hint>
      )}
      {candidates.length ? (
        candidates.map((c) => <Candidate key={c.id} candidate={c} />)
      ) : (
        <Box sx={{ ...card, mt: 1.5 }}>
          <Hint>No matching candidates. Research results will appear here for review.</Hint>
        </Box>
      )}
    </>
  );
}
