import { useState } from "react";
import PropTypes from "prop-types";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Switch,
  Typography,
} from "@mui/material";
import { card, dateLabel, groups, Hint, row, stages, useOutreach } from "./common";

export default function SequenceLaunch({ group, editing }) {
  const { data, save, changeTab, busy } = useOutreach();
  const [review, setReview] = useState(null);
  const plan = data.launch?.[group];
  if (!plan || group === "out_of_scope") return null;
  const schedule = data.schedules[group];
  const { enabled, limit, hours } = schedule;
  const name = groups[group];
  const issues = [...plan.blockers];
  if (editing && !enabled) issues.unshift("Save or discard your edits before starting.");
  const blocked = !!issues.length;
  const next = dateLabel(plan.next, schedule.timezone);
  const copies = data.templates[group].slice(0, schedule.stages);
  const toggle = () => {
    if (enabled) save("stopGroup", { group }, name + " schedule paused.");
    else setReview(plan.review);
  };
  const approve = () => {
    setReview(null);
    save("launch", { group, review, approve: true }, name + " approved and scheduled.");
  };
  return (
    <Box sx={{ ...card, mt: 2, bgcolor: "#f6f9fc", overflowWrap: "anywhere" }}>
      <Box sx={{ ...row, justifyContent: "space-between" }}>
        <Typography variant="subtitle2" component="h3">
          {name} · {plan.expected} projected for {next}
        </Typography>
        <FormControlLabel
          sx={{ m: 0 }}
          label={enabled ? "Schedule on" : "Start " + name}
          control={
            <Switch
              size="small"
              inputProps={{ "aria-label": name + " sending schedule" }}
              checked={enabled}
              disabled={busy || (!enabled && blocked)}
              onChange={toggle}
            />
          }
        />
      </Box>
      <Hint>
        Up to {limit} new introductions every {hours} hours · {data.dailyCap} emails per day across
        all groups
      </Hint>
      <Box component="details" sx={{ mt: 1, fontSize: 14 }}>
        <Box component="summary" sx={{ cursor: "pointer", fontWeight: 600 }}>
          {blocked ? "Before sending (" + issues.length + ")" : "Sending checks"} · {plan.total}{" "}
          {plan.total === 1 ? "contact" : "contacts"} · {plan.verified} verified
        </Box>
        <Box mt={1}>
          <Hint>
            {plan.first} with a recorded send count of zero · {plan.documented} with a documented
            basis. Check prior sends in HubSpot. Never reset existing history.
          </Hint>
          {blocked && (
            <Box component="ul" sx={{ pl: 2.5, my: 1 }}>
              {issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </Box>
          )}
          <Box sx={row}>
            <Button onClick={() => changeTab(2)}>Review contacts</Button>
            <Button onClick={() => changeTab(1, group + "-time")}>Review schedule</Button>
          </Box>
        </Box>
      </Box>
      <Dialog
        open={!!review && review === plan.review && !blocked && !enabled}
        onClose={() => setReview(null)}
        aria-labelledby="sequence-approval"
        fullWidth
      >
        <DialogTitle id="sequence-approval">Start {name} outreach?</DialogTitle>
        <DialogContent dividers sx={{ overflowWrap: "anywhere" }}>
          <Typography variant="body2">
            Approve these emails and enable recurring delivery from {data.sender}. The next run is{" "}
            {next} with {plan.expected} projected. Eligible contacts can change before each run.
          </Typography>
          {copies.map((slot, i) => {
            const copy = slot.published || slot.draft;
            return (
              <Box key={stages[i]} mt={2}>
                <Hint>
                  {stages[i]}
                  {i ? " · Wait " + schedule["wait" + i] + " days" : ""}
                </Hint>
                <Typography variant="subtitle2">{copy?.subject}</Typography>
                <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
                  {copy?.body}
                </Typography>
              </Box>
            );
          })}
          <Box mt={2} sx={{ whiteSpace: "pre-line" }}>
            <Hint>Every email includes the following footer and a personal unsubscribe link.</Hint>
            <Hint>{data.footer}</Hint>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReview(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy} onClick={approve}>
            Approve and schedule
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
SequenceLaunch.propTypes = {
  group: PropTypes.string.isRequired,
  editing: PropTypes.bool.isRequired,
};
