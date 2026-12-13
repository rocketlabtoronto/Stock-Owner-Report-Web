import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  FormControlLabel,
  Switch,
  Typography,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
} from "@mui/material";
import PropTypes from "prop-types";
import {
  activeGroups,
  card,
  dateLabel,
  Field,
  groups,
  Hint,
  human,
  row,
  stages,
  toronto,
  useOutreach,
} from "./common";

const presets = { talks: ["10:00", 12], ria: ["10:30", 2], investors: ["11:00", 3] };
const fields = {
  time: ["Start", "time"],
  hours: ["Every (h)", "number", 1],
  limit: ["New per run", "number", 0],
  wait1: ["1st wait (d)", "number", 1],
  wait2: ["2nd wait (d)", "number", 1],
  timezone: ["Time zone", "text"],
};

function RunPreview({ preview, timezone }) {
  const [page, setPage] = useState(0);
  const results = preview.recipients || [];
  return (
    <Box sx={{ ...card, mt: 2 }}>
      <Typography variant="subtitle2" component="h4">
        Preview next run · {dateLabel(preview.runs?.[0], timezone)}
      </Typography>
      <Hint>
        Simulation only. No contacts, quotas or budgets changed. Other projected runs{" "}
        {preview.runs
          ?.slice(1)
          .map((r) => dateLabel(r, timezone))
          .join(" · ") || "—"}
      </Hint>
      {results.length ? (
        <TableContainer sx={{ mt: 1.5 }}>
          <Table aria-label="Simulated recipients" sx={{ minWidth: 490 }}>
            <TableHead>
              <TableRow>
                {["Recipient", "Stage", "Outcome"].map((k) => (
                  <TableCell key={k}>{k}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {results.slice(page * 15, page * 15 + 15).map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    {c.name}
                    <Hint>{c.email}</Hint>
                  </TableCell>
                  <TableCell>{stages[c.stage - 1] || "—"}</TableCell>
                  <TableCell>{c.reason ? human(c.reason) : "Selected"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {results.length > 15 && (
            <Box sx={row}>
              <Button disabled={!page} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              Page {page + 1} of {Math.ceil(results.length / 15)}
              <Button
                disabled={(page + 1) * 15 >= results.length}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </Box>
          )}
        </TableContainer>
      ) : (
        <Hint>No contacts in this preview. Check eligibility and the group schedule.</Hint>
      )}
    </Box>
  );
}
RunPreview.propTypes = {
  preview: PropTypes.object.isRequired,
  timezone: PropTypes.string.isRequired,
};

function ScheduleRow({ group, cap }) {
  const { data, save, request, busy } = useOutreach();
  const [changes, setChanges] = useState({});
  const [impact, setImpact] = useState(null);
  const [loading, setLoading] = useState(false);
  const saved = data.schedules[group];
  const schedule = { ...saved, ...changes };
  const before = data.forecasts[group] || {};
  const edited = Object.keys(changes).some((k) => saved[k] !== schedule[k]);
  const preview = impact?.cap === cap && impact.data === data ? impact.result : null;
  const patch = (change) => {
    setChanges((old) => ({ ...old, ...change }));
    setImpact(null);
  };
  async function simulate() {
    setLoading(true);
    const result = await request("previewRun", { group, schedule, dailyCap: cap });
    setImpact({ cap, result, data });
    setLoading(false);
  }
  async function apply() {
    if (
      schedule.enabled &&
      !saved.enabled &&
      !window.confirm("Enable the " + groups[group] + " schedule for introductions and follow-ups?")
    )
      return;
    if (await save("schedule", { group, schedule }, groups[group] + " schedule saved.")) {
      setChanges({});
      setImpact(null);
    }
  }
  const preset = () => {
    const [time, limit] = presets[group];
    patch({ time, limit, hours: 24, wait1: 5, wait2: 7, timezone: toronto });
  };
  return (
    <Box role="row" sx={{ borderTop: 1, borderColor: "divider", py: 2.25 }}>
      <Box role="cell">
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: {
              xs: "repeat(2,minmax(0,1fr))",
              sm: "repeat(3,minmax(0,1fr))",
              lg: "1fr 1.3fr repeat(4,1fr) 1.75fr",
            },
            gap: 1.5,
            alignItems: "center",
          }}
        >
          <Box>
            <Typography variant="subtitle2" component="h3">
              {groups[group]}
            </Typography>
            <FormControlLabel
              sx={{ m: 0 }}
              label={schedule.enabled ? "Enabled" : "Paused"}
              control={
                <Switch
                  size="small"
                  inputProps={{ "aria-label": "Enable " + groups[group] }}
                  checked={schedule.enabled}
                  disabled={busy || loading}
                  onChange={(e) => patch({ enabled: e.target.checked })}
                />
              }
            />
          </Box>
          {Object.entries(fields).map(([key, [label, type, min]]) => (
            <Field
              key={key}
              id={group + "-" + key}
              label={label}
              value={schedule[key]}
              type={type}
              min={min}
              disabled={busy || loading}
              onChange={(value) => patch({ [key]: value })}
            />
          ))}
        </Box>
        <Box sx={{ ...row, mt: 1.5, justifyContent: "space-between" }}>
          <Box sx={row}>
            <Chip
              label={(before.introductions ?? 0) + " eligible introductions"}
              variant="outlined"
            />
            <Chip label={(before.followups ?? 0) + " due follow-ups"} variant="outlined" />
          </Box>
          <Box sx={{ ...row, gap: 0.5 }}>
            <Button onClick={preset} disabled={loading || busy}>
              Use SOR preset
            </Button>
            <Button variant="outlined" onClick={simulate} disabled={loading || busy}>
              {loading ? "Checking…" : "Preview next run"}
            </Button>
            <Button
              variant="contained"
              onClick={apply}
              disabled={busy || loading || !edited || !preview || cap !== data.dailyCap}
            >
              Save {groups[group]}
            </Button>
          </Box>
        </Box>
        <Hint>
          {saved.enabled && !data.paused ? "Next three" : "Projected if resumed"} ·{" "}
          {before.runs?.map((r) => dateLabel(r, saved.timezone)).join("  /  ") ||
            "No runs scheduled"}
        </Hint>
        {(edited || cap !== data.dailyCap) && (
          <Alert severity="info" sx={{ mt: 1.5 }}>
            {preview
              ? "Projected introductions " +
                before.introductions +
                " → " +
                preview.introductions +
                " and follow-ups " +
                before.followups +
                " → " +
                preview.followups +
                ". "
              : "Preview these changes before saving. "}
            {cap !== data.dailyCap && "Save the daily cap before saving a schedule. "}
            Previous sends stay recorded.
          </Alert>
        )}
        {preview && (
          <RunPreview
            key={JSON.stringify(schedule) + cap}
            preview={preview}
            timezone={schedule.timezone}
          />
        )}
      </Box>
    </Box>
  );
}
ScheduleRow.propTypes = {
  group: PropTypes.string.isRequired,
  cap: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired,
};

export default function Scheduling() {
  const { data, save, busy } = useOutreach();
  const [mailbox, setMailbox] = useState({});
  const { dailyCap, fallback } = { ...data, ...mailbox };
  const changed = dailyCap !== data.dailyCap || fallback !== data.fallback;
  return (
    <>
      <Box sx={row}>
        <Field
          label="Daily mailbox cap"
          type="number"
          min={0}
          sx={{ maxWidth: 230 }}
          value={dailyCap}
          onChange={(v) => setMailbox({ ...mailbox, dailyCap: v })}
        />
        <Field
          label="Fallback first name"
          sx={{ maxWidth: 230 }}
          value={fallback}
          onChange={(v) => setMailbox({ ...mailbox, fallback: v })}
        />
        <Button
          variant="outlined"
          disabled={busy || !changed || !fallback?.trim() || dailyCap === "" || dailyCap < 0}
          onClick={async () => {
            if (await save("settings", { dailyCap, fallback }, "Mailbox settings saved."))
              setMailbox({});
          }}
        >
          Save mailbox settings
        </Button>
      </Box>
      <Box my={2}>
        <Hint>
          One cap covers every stage and group. Due follow-ups take priority. Set new introductions
          to zero to send only follow-ups. Pausing stops both. Overflow waits for the next run.
        </Hint>
      </Box>
      <Box role="table" aria-label="Group schedules">
        <Box role="rowgroup">
          {activeGroups.map((g) => (
            <ScheduleRow key={g} group={g} cap={dailyCap} />
          ))}
        </Box>
      </Box>
      <Box sx={{ ...card, bgcolor: "background.default" }}>
        <Typography variant="subtitle2" component="h3">
          How timing affects volume
        </Typography>
        <Hint>
          The SOR preset starts up to 17 conversations daily. With all three stages active, that can
          reach 51 emails per day before the cap, assuming no replies or backlog. Applying a preset
          keeps each group’s on/off setting.
        </Hint>
        <Box mt={1}>
          <Hint>
            Waits use local calendar days from Outlook acceptance. A late follow-up moves the next
            date. Daily schedules follow daylight saving time. Missed runs never increase the next
            quota.
          </Hint>
        </Box>
      </Box>
    </>
  );
}
