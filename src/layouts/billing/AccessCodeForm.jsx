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

  // The theme drops MUI's notched outline, so a floating label would collide with the border.
  return (
    <Box component="form" onSubmit={submit} noValidate>
      <Typography component="label" htmlFor="subscription-access-code"
        sx={{ display: "block", mb: 0.75, fontSize: 13, fontWeight: 600, color: "#0d1b2a" }}>
        Access code
      </Typography>
      <Box sx={{ display: "flex", gap: 1 }}>
        <TextField
          id="subscription-access-code"
          fullWidth
          value={code}
          autoComplete="off"
          disabled={busy}
          error={Boolean(error)}
          onChange={(event) => { setCode(event.target.value); setError(""); }}
          inputProps={{
            spellCheck: false,
            maxLength: 128,
            autoCapitalize: "characters",
            "aria-invalid": Boolean(error),
            "aria-describedby": error
              ? "subscription-code-help subscription-code-error"
              : "subscription-code-help",
          }}
          sx={{
            "& .MuiInputBase-root": { height: 40, borderColor: error ? "#a12620 !important" : undefined },
            "& input": { px: "0 !important", letterSpacing: "0.04em" },
          }}
        />
        <Button type="submit" variant="outlined" disabled={busy || !code.trim()}
          sx={{
            flexShrink: 0,
            height: 40,
            px: 2.5,
            borderRadius: 0,
            border: "1px solid #0d1b2a",
            color: "#0d1b2a",
            fontSize: 13,
            fontWeight: 600,
            letterSpacing: 0,
            textTransform: "none",
            whiteSpace: "nowrap",
            "&:hover": { backgroundColor: "#0d1b2a", color: "#ffffff", borderColor: "#0d1b2a", transform: "none" },
            "&:focus-visible": { outline: "2px solid #0d1b2a", outlineOffset: 2 },
            "&.Mui-disabled": { borderColor: "#d6d9de", color: "#8c98a8", opacity: 1 },
          }}>
          {busy ? "Redeeming…" : "Redeem code"}
        </Button>
      </Box>
      {error ? (
        <Typography id="subscription-code-error" role="alert"
          sx={{ mt: 1, fontSize: 13, lineHeight: 1.5, color: "#a12620" }}>
          {error}
        </Typography>
      ) : null}
      <Typography id="subscription-code-help" sx={{ mt: 1, fontSize: 13, lineHeight: 1.5, color: "#4b5563" }}>
        Have a code? Enter it for free access through December 31, 2027.
      </Typography>
    </Box>
  );
}

AccessCodeForm.propTypes = {
  signedIn: PropTypes.bool.isRequired,
  resume: PropTypes.bool.isRequired,
  onResume: PropTypes.func.isRequired,
  onSignIn: PropTypes.func.isRequired,
};
