import { useState } from "react";
import PropTypes from "prop-types";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Paper from "@mui/material/Paper";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import adminService from "services/adminService";

export function loginErrorMessage(error) {
  if (error.status === 429) {
    const seconds = Number(error.body?.retryAfterSeconds);
    return Number.isFinite(seconds) && seconds > 0
      ? `Too many failed attempts. Try again in about ${Math.max(1, Math.ceil(seconds / 60))} minute(s).`
      : "Too many failed attempts. Try again later.";
  }
  return error.message;
}

export default function LoginForm({ notice, onSignedIn }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { token } = await adminService.login(username.trim(), password);
      setPassword("");
      onSignedIn(token);
    } catch (err) {
      setError(loginErrorMessage(err));
      setBusy(false);
    }
  };

  const message = error || notice;

  return (
    <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", p: 2 }}>
      <Paper component="form" onSubmit={submit} sx={{ p: 4, width: "100%", maxWidth: 380 }} elevation={2}>
        <Typography variant="h5" component="h1" gutterBottom>
          Administration
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Stock Owner Report. Authorized administrators only.
        </Typography>
        {message && (
          <Alert severity={error ? "error" : "info"} sx={{ mb: 2 }}>
            {message}
          </Alert>
        )}
        <TextField
          label="Username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
          autoFocus
          fullWidth
          margin="dense"
        />
        <TextField
          label="Password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          fullWidth
          margin="dense"
        />
        <Button type="submit" variant="contained" fullWidth disabled={busy || !username.trim() || !password} sx={{ mt: 2 }}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
      </Paper>
    </Box>
  );
}

LoginForm.propTypes = {
  notice: PropTypes.string,
  onSignedIn: PropTypes.func.isRequired,
};
