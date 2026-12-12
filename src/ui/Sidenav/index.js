import { useEffect, useRef } from "react";
import { useLocation, NavLink } from "react-router-dom";
import PropTypes from "prop-types";
import List from "@mui/material/List";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import useMediaQuery from "@mui/material/useMediaQuery";
import SidenavItem from "ui/Sidenav/SidenavItem";
import SidenavRoot from "ui/Sidenav/SidenavRoot";
import { useCustomController, setMiniSidenav } from "context";
import { signOut, useAccount } from "stores/useSessionStore";

function Sidenav({ routes }) {
  const [{ miniSidenav }, dispatch] = useCustomController();
  const { pathname } = useLocation();
  const itemName = pathname.split("/")[1];
  const accountStatus = useAccount().status;
  const isSignedIn = accountStatus === "signedIn";
  const isDesktop = useMediaQuery((theme) => theme.breakpoints.up("xl"));
  const launcherRef = useRef(null);
  const navigationRef = useRef(null);
  const isHidden = !isDesktop && miniSidenav;
  const launcherLabel = miniSidenav ? "Open Menu" : "Close Menu";

  useEffect(() => {
    setMiniSidenav(dispatch, !isDesktop);
  }, [dispatch, isDesktop, pathname]);

  useEffect(() => {
    if (!miniSidenav) navigationRef.current.scrollTop = 0;
  }, [miniSidenav, pathname]);

  useEffect(() => {
    if (isDesktop || miniSidenav) return undefined;
    const handleKeyDown = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setMiniSidenav(dispatch, true);
      launcherRef.current?.focus();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [dispatch, isDesktop, miniSidenav]);

  return (
    <>
      {!isDesktop && (
        <Tooltip title={launcherLabel} placement="right">
          <IconButton
            ref={launcherRef}
            aria-label={launcherLabel}
            aria-controls="main-navigation"
            aria-expanded={!miniSidenav}
            onClick={() => setMiniSidenav(dispatch, !miniSidenav)}
            sx={(theme) => ({
              position: "fixed",
              top: "50%",
              left: miniSidenav ? 0 : `min(${theme.functions.pxToRem(284)}, calc(100% - 44px))`,
              transform: "translateY(-50%)",
              zIndex: theme.zIndex.drawer + 1,
              width: 44,
              height: 56,
              borderRadius: "0 8px 8px 0",
              backgroundColor: "#0d1b2a",
              color: "#ffffff",
              boxShadow: "2px 3px 8px rgba(13, 27, 42, 0.18)",
              transition: theme.transitions.create(["left", "background-color"], {
                easing: theme.transitions.easing.sharp,
                duration: theme.transitions.duration.shorter,
              }),
              "&:hover": { backgroundColor: "#1a3a5c" },
              "&.Mui-focusVisible": {
                outline: "2px solid #1976d2",
                outlineOffset: 2,
              },
              "@media (prefers-reduced-motion: reduce)": { transition: "none" },
            })}
          >
            <span aria-hidden="true" style={{ fontSize: 28, lineHeight: 1 }}>
              {miniSidenav ? "\u203a" : "\u2039"}
            </span>
          </IconButton>
        </Tooltip>
      )}
      <SidenavRoot
        variant="permanent"
        ownerState={{ miniSidenav }}
        PaperProps={{
          ref: navigationRef,
          id: "main-navigation",
          component: "nav",
          "aria-label": "Main navigation",
          "aria-hidden": isHidden || undefined,
          ...(isHidden ? { inert: "" } : {}),
        }}
      >
        <List sx={{ mt: 1, px: 1 }}>
          {routes
            .filter((route) => !route.hidden)
            .map(({ key, route, name, icon }) => (
              <NavLink
                to={
                  accountStatus === "signedOut" &&
                  (key === "balanceSheet" || key === "incomeStatement")
                    ? "/brokeragesAndAccounts"
                    : route
                }
                key={key}
              >
                <SidenavItem name={name} icon={icon} active={key === itemName} />
              </NavLink>
            ))}
        </List>
        <div style={{ flexGrow: 1 }} />
        {isSignedIn && (
          <div style={{ padding: "12px 16px", marginTop: "auto" }}>
            <Button
              onClick={signOut}
              variant="contained"
              fullWidth
              sx={{
                py: 1.1,
                fontWeight: 700,
                borderRadius: 0,
                backgroundColor: "#0d1b2a",
                boxShadow: "none",
                textTransform: "uppercase",
                letterSpacing: 1.2,
                fontSize: 12,
                "&:hover": { backgroundColor: "#1a3a5c", boxShadow: "none" },
              }}
            >
              Sign Out
            </Button>
          </div>
        )}
      </SidenavRoot>
    </>
  );
}

Sidenav.propTypes = { routes: PropTypes.arrayOf(PropTypes.object).isRequired };

export default Sidenav;
