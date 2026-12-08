import { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Box, Button, TextField, Typography } from "@mui/material";
import { redeemAccessCode } from "stores/useSessionStore";
import { PENDING_CODE_KEY } from "layouts/brokeragesAndAccounts/workspace/workspaceActions";

export default function AccessCodeForm({ signedIn, resume, onResume, onSignIn }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  async function redeem(value) {
    setBusy(true);
    setError("");
    try {
      await redeemAccessCode(value);
      setCode("");
    } catch (e) {
      setError(e.message || "Could not redeem the code. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!signedIn || !resume || started.current) return;
    started.current = true;
    onResume();
    try {
      const saved = sessionStorage.getItem(PENDING_CODE_KEY);
      sessionStorage.removeItem(PENDING_CODE_KEY);
      if (saved) {
        setCode(saved);
        redeem(saved);
      } else {
        setError("Enter your access code again to redeem it.");
      }
    } catch {
      setError("Enter your access code again to redeem it.");
    }
  }, [signedIn, resume, onResume]);

  const submit = (event) => {
    event.preventDefault();
    if (busy || !code.trim()) return;
    if (signedIn) {
      redeem(code);
    } else {
      // Only the visitor's input is kept in this tab across the full-page OAuth redirect.
      try {
        sessionStorage.setItem(PENDING_CODE_KEY, code);
      } catch {
        setError("Your browser cannot save this code during sign-in. Enter it again after signing in.");
      }
      onSignIn();
    }
  };

  return (
    <Box component="form" onSubmit={submit} sx={{ mt: 2.5, pt: 2.5, borderTop: "1px solid #d6d9de" }}>
      <TextField
        id="subscription-access-code"
        label="Access code"
        size="small"
        fullWidth
        value={code}
        autoComplete="off"
        disabled={busy}
        error={Boolean(error)}
        onChange={(event) => { setCode(event.target.value); setError(""); }}
        inputProps={{ spellCheck: false, maxLength: 128, "aria-describedby": error
          ? "subscription-access-code-helper-text subscription-code-error"
          : "subscription-access-code-helper-text" }}
        helperText="Have a code? Enter it for free access through December 31, 2027."
        FormHelperTextProps={{ sx: { mx: 0, fontSize: 13 } }}
      />
      {error && <Typography id="subscription-code-error" role="alert" sx={{ mt: 1, fontSize: 14, color: "#a12620" }}>{error}</Typography>}
      <Button type="submit" variant="contained" disabled={busy || !code.trim()}
        sx={{ mt: 1.5, textTransform: "none", fontWeight: 600 }}>
        {busy ? "Redeeming…" : "Redeem code"}
      </Button>
    </Box>
  );
}

AccessCodeForm.propTypes = {
  signedIn: PropTypes.bool.isRequired,
  resume: PropTypes.bool.isRequired,
  onResume: PropTypes.func.isRequired,
  onSignIn: PropTypes.func.isRequired,
};
