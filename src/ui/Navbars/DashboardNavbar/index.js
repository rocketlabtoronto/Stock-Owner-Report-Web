import PropTypes from "prop-types";
import AppBar from "@mui/material/AppBar";
import Toolbar from "@mui/material/Toolbar";
import Box from "@mui/material/Box";
import AccountControls from "./AccountControls";

function DashboardNavbar({ absolute = false }) {
  return (
    <AppBar
      position={absolute ? "absolute" : "static"}
      color="inherit"
      elevation={0}
      sx={{
        zIndex: 1201,
        background: "#ffffff !important",
        borderBottom: "1px solid #d6d9de",
        boxShadow: "none !important",
      }}
    >
      <Toolbar sx={{ display: "flex", alignItems: "center", minHeight: 64 }}>
        <Box sx={{ flexGrow: 1 }} />
        <AccountControls />
      </Toolbar>
    </AppBar>
  );
}

DashboardNavbar.propTypes = { absolute: PropTypes.bool };

export default DashboardNavbar;
