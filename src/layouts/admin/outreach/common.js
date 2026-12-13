import { createContext, useContext, useId } from "react";
import PropTypes from "prop-types";
import { Box, Link, TextField, Typography, createTheme } from "@mui/material";

export const Outreach = createContext(null);
export const useOutreach = () => useContext(Outreach);

export const groups = {
  talks: "Talks",
  ria: "RIA",
  investors: "Investors",
  out_of_scope: "Out of Scope",
};
export const activeGroups = ["talks", "ria", "investors"];
export const stages = ["Introductory Email", "1st Follow-up", "2nd Follow-up"];
export const toronto = "America/Toronto";

export function dateLabel(value, zone = toronto) {
  if (!value || !Number.isFinite(Date.parse(value))) return "—";
  try {
    return new Date(value).toLocaleString("en-CA", {
      timeZone: zone,
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    });
  } catch {
    return new Date(value).toISOString();
  }
}
export const money = (amount) =>
  Number(amount ?? 0).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 4,
  });
export const human = (value) => String(value || "—").replace(/_/g, " ");
export const row = { display: "flex", alignItems: "center", gap: 1.25, flexWrap: "wrap" };
export const card = {
  p: { xs: 1.5, sm: 2.5 },
  border: 1,
  borderColor: "divider",
  borderRadius: 1,
  minWidth: 0,
};
export const grid = (columns = 2) => ({
  display: "grid",
  gridTemplateColumns: {
    xs: "1fr",
    sm: "repeat(" + Math.min(columns, 2) + ",minmax(0,1fr))",
    md: "repeat(" + columns + ",minmax(0,1fr))",
  },
  gap: 2,
});
export const theme = createTheme({
  palette: {
    primary: { main: "#1a3a5c" },
    secondary: { main: "#006655" },
    text: { primary: "#0d1b2a", secondary: "#536477" },
    divider: "#d6dfe8",
    background: { default: "#f5f8fb" },
  },
  typography: {
    fontFamily: '"Inter","Helvetica Neue",Arial,sans-serif',
    button: { fontWeight: 600, textTransform: "none" },
    subtitle1: { fontSize: "1.05rem", fontWeight: 650 },
    subtitle2: { fontWeight: 650 },
    caption: { fontSize: "0.79rem", lineHeight: 1.5 },
  },
  shape: { borderRadius: 6 },
  components: {
    MuiButton: {
      defaultProps: { size: "small", disableElevation: true },
      styleOverrides: { root: { minHeight: 36, paddingInline: 12 } },
    },
    MuiButtonBase: {
      styleOverrides: {
        root: { "&.Mui-focusVisible": { outline: "3px solid #3485ac", outlineOffset: 2 } },
      },
    },
    MuiTable: { defaultProps: { size: "small" } },
    MuiTableCell: {
      styleOverrides: {
        root: { padding: "12px", verticalAlign: "top" },
        head: { background: "#f5f8fb", fontWeight: 600 },
      },
    },
    MuiChip: {
      defaultProps: { size: "small" },
      styleOverrides: { root: { fontSize: 12, fontWeight: 600 } },
    },
    MuiTab: { styleOverrides: { root: { minWidth: 0, paddingInline: 16, minHeight: 49 } } },
  },
});

export function Field({
  id,
  label,
  options,
  value,
  onChange,
  type = "text",
  min,
  max,
  step,
  ...props
}) {
  const autoId = useId();
  return (
    <TextField
      size="small"
      fullWidth
      id={id || autoId}
      label={label}
      type={type}
      select={!!options}
      SelectProps={options ? { native: true } : undefined}
      inputProps={{ min, max, step }}
      InputLabelProps={{ shrink: true }}
      value={value ?? ""}
      onChange={(event) =>
        onChange(
          type === "number" && event.target.value !== ""
            ? Number(event.target.value)
            : event.target.value
        )
      }
      {...props}
    >
      {options &&
        Object.entries(options).map(([key, title]) => (
          <option key={key} value={key}>
            {title}
          </option>
        ))}
    </TextField>
  );
}
Field.propTypes = {
  id: PropTypes.string,
  label: PropTypes.string.isRequired,
  options: PropTypes.object,
  value: PropTypes.any,
  onChange: PropTypes.func.isRequired,
  type: PropTypes.string,
  min: PropTypes.number,
  max: PropTypes.number,
  step: PropTypes.number,
};

export function Hint({ children }) {
  return (
    <Typography component="div" variant="body2" color="text.secondary">
      {children}
    </Typography>
  );
}
Hint.propTypes = { children: PropTypes.node };

export function SourceLink({ url, children }) {
  let href;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:") href = parsed.href;
  } catch {
    // External evidence may be plain text instead of a URL.
  }
  return href ? (
    <Link
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      sx={{ fontWeight: 600, color: "#106483", overflowWrap: "anywhere" }}
    >
      {children || href} ↗
    </Link>
  ) : (
    <Box component="span">{url || "—"}</Box>
  );
}
SourceLink.propTypes = { url: PropTypes.string, children: PropTypes.node };
