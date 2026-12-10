import PropTypes from "prop-types";
import Box from "@mui/material/Box";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";

// The theme fixes the input element's height, which clips descenders in the typed text.
export const inputSx = {
  "& .MuiInputBase-input": { height: "auto !important", lineHeight: "1.6 !important", padding: "2px 0 2px 6px !important" },
};

// The shared theme styles the input box itself, which collides with MUI's floating
// outlined label, so the label is rendered above the input instead.
export default function Field({ id, label, ...props }) {
  return (
    <Box sx={{ mt: 1.5 }}>
      <Typography component="label" htmlFor={id} variant="body2" sx={{ display: "block", mb: 0.5, fontWeight: 600 }}>
        {label}
      </Typography>
      <TextField id={id} fullWidth size="small" sx={inputSx} {...props} />
    </Box>
  );
}

Field.propTypes = {
  id: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
};
