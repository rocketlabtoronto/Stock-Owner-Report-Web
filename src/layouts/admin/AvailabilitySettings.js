import { useCallback, useEffect, useState } from "react";
import PropTypes from "prop-types";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import FormControlLabel from "@mui/material/FormControlLabel";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import adminService from "services/adminService";

export default function AvailabilitySettings({ token, onExpired }) {
  const [settings, setSettings] = useState(null);
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const run = useCallback(async (nextSettings) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = nextSettings
        ? await adminService.setAvailability(token, nextSettings)
        : await adminService.getAvailability(token);
      setSaved(result);
      setSettings(result);
      if (nextSettings) setNotice("Availability settings saved.");
    } catch (requestError) {
      if (requestError.status === 401) onExpired(requestError.message);
      else setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }, [token, onExpired]);

  useEffect(() => { run(); }, [run]);

  const changed = settings && (
    settings.enterAppEnabled !== saved.enterAppEnabled ||
    settings.brokerageConnectionEnabled !== saved.brokerageConnectionEnabled
  );

  const toggle = (key, checked) => {
    setSettings((previous) => ({ ...previous, [key]: checked }));
    setNotice("");
  };

  return (
    <Paper component="section" variant="outlined" aria-labelledby="availability-title" sx={{ p: 2, mb: 3 }}>
      <Typography id="availability-title" component="h2" variant="h6">App availability</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Changes apply to this environment on the next page load. Turning off brokerage connections does not remove existing portfolios.
      </Typography>
      {settings ? (
        <Box component="form" onSubmit={(event) => { event.preventDefault(); if (changed && !busy) run(settings); }}>
          <Box sx={{ display: "flex", flexWrap: "wrap", columnGap: 2 }}>
            <FormControlLabel label="Enable Enter the App" control={
              <Checkbox checked={settings.enterAppEnabled} disabled={busy} onChange={(event) => toggle("enterAppEnabled", event.target.checked)} />
            } />
            <FormControlLabel label="Enable Connect a Brokerage" control={
              <Checkbox checked={settings.brokerageConnectionEnabled} disabled={busy} onChange={(event) => toggle("brokerageConnectionEnabled", event.target.checked)} />
            } />
          </Box>
          <Button type="submit" variant="outlined" size="small" disabled={busy || !changed}>
            {busy ? "Saving..." : "Save availability"}
          </Button>
        </Box>
      ) : !error && <Typography variant="body2">Loading availability settings...</Typography>}
      {error && (
        <Alert severity="error" sx={{ mt: 1 }} action={!settings && (
          <Button color="inherit" size="small" disabled={busy} onClick={() => run()}>Retry availability</Button>
        )}>{error}</Alert>
      )}
      {notice && <Typography role="status" variant="body2" sx={{ mt: 1 }}>{notice}</Typography>}
    </Paper>
  );
}

AvailabilitySettings.propTypes = {
  token: PropTypes.string.isRequired,
  onExpired: PropTypes.func.isRequired,
};
