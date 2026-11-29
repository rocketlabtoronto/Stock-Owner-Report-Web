import { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Divider from "@mui/material/Divider";
import MenuItem from "@mui/material/MenuItem";
import MenuList from "@mui/material/MenuList";
import Popover from "@mui/material/Popover";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import SignInModal from "layouts/brokeragesAndAccounts/workspace/SignInModal";
import { signOut, useAccount } from "stores/useSessionStore";

const STATUS_ID = "account-status";
const MENU_BUTTON_ID = "account-menu-button";
const MENU_ID = "account-menu";
const MENU_SUMMARY_ID = "account-menu-summary";
// Signing out removes the focused menu button, so focus moves to Sign in. The window keeps a
// session that expires later from taking focus as well.
const FOCUS_HANDOFF_MS = 5000;

const NAVY = "#0d1b2a";
const MUTED = "#5a6473";
const BORDER = "#d6d9de";

const visuallyHidden = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
};
const ellipsis = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const caption = { fontSize: 12, lineHeight: 1.35, color: MUTED };
const menuDetail = { fontSize: 12.5, lineHeight: 1.5, color: MUTED };
const reducedMotion = { "@media (prefers-reduced-motion: reduce)": { animation: "none" } };

// Sized like the signed-in controls, so the header does not jump when the session is known.
function CheckingSession() {
  return (
    <Box role="status" sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
      <Box component="span" sx={visuallyHidden}>
        Checking sign-in status…
      </Box>
      <Box
        aria-hidden="true"
        sx={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 0.75 }}
      >
        <Skeleton variant="rectangular" width={136} height={10} sx={reducedMotion} />
        <Skeleton variant="rectangular" width={104} height={8} sx={reducedMotion} />
      </Box>
      <Skeleton
        aria-hidden="true"
        variant="rectangular"
        width={36}
        height={36}
        sx={reducedMotion}
      />
    </Box>
  );
}

function SignedOut({ buttonRef }) {
  const [signInOpen, setSignInOpen] = useState(false);

  return (
    <>
      <Typography
        id={STATUS_ID}
        sx={{ fontSize: 13, fontWeight: 600, color: MUTED, whiteSpace: "nowrap" }}
      >
        Signed out
      </Typography>
      <Button
        ref={buttonRef}
        variant="contained"
        aria-haspopup="dialog"
        aria-describedby={STATUS_ID}
        onClick={() => setSignInOpen(true)}
        sx={{ flexShrink: 0, letterSpacing: 1.2 }}
      >
        Sign in
      </Button>
      {signInOpen && <SignInModal open onClose={() => setSignInOpen(false)} />}
    </>
  );
}

SignedOut.propTypes = {
  buttonRef: PropTypes.shape({ current: PropTypes.object }).isRequired,
};

function SignedIn({ account, onSignOut }) {
  const { name, email, providerName } = account;
  const [anchor, setAnchor] = useState(null);
  const open = Boolean(anchor);
  const close = () => setAnchor(null);
  const signedInAs = name ? "Signed in as" : "Signed in";

  return (
    <>
      <ButtonBase
        id={MENU_BUTTON_ID}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? MENU_ID : undefined}
        onClick={(event) => setAnchor(event.currentTarget)}
        sx={{
          minWidth: 0,
          maxWidth: "min(100%, 400px)",
          gap: 1.25,
          px: 1,
          py: 0.5,
          border: "1px solid transparent",
          font: "inherit",
          textAlign: "right",
          "&:hover, &[aria-expanded='true']": { backgroundColor: "#f7f7f5", borderColor: BORDER },
          "&.Mui-focusVisible": { outline: `2px solid ${NAVY}`, outlineOffset: 1 },
        }}
      >
        <Box
          component="span"
          sx={{ display: "flex", flexDirection: "column", alignItems: "flex-end", minWidth: 0 }}
        >
          <Box
            component="span"
            sx={{ display: "flex", alignItems: "baseline", columnGap: 0.5, maxWidth: "100%" }}
          >
            <Box component="span" sx={{ ...caption, flexShrink: 0, whiteSpace: "nowrap" }}>
              {signedInAs}
            </Box>{" "}
            {name && (
              <Box
                component="span"
                sx={{ ...ellipsis, fontSize: 13, fontWeight: 600, lineHeight: 1.35, color: NAVY }}
              >
                {name}
              </Box>
            )}
          </Box>{" "}
          {providerName && (
            <Box component="span" sx={{ ...caption, ...ellipsis, maxWidth: "100%" }}>
              Signed in with {providerName}
            </Box>
          )}
        </Box>
        <Avatar
          aria-hidden="true"
          sx={{
            display: { xs: "none", sm: "flex" },
            flexShrink: 0,
            width: 36,
            height: 36,
            borderRadius: 0,
            border: `1px solid ${BORDER}`,
            backgroundColor: NAVY,
            color: "#ffffff",
            fontSize: 14,
            fontWeight: 700,
            letterSpacing: "0.04em",
          }}
        >
          {[...name][0]?.toUpperCase()}
        </Avatar>
        <KeyboardArrowDownIcon sx={{ flexShrink: 0, width: 18, height: 18, color: MUTED }} />
      </ButtonBase>
      <Popover
        open={open}
        anchorEl={anchor}
        onClose={close}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{
          paper: {
            sx: {
              mt: 0.5,
              minWidth: 240,
              maxWidth: "min(320px, calc(100vw - 32px))",
              backgroundColor: "#ffffff",
              border: `1px solid ${BORDER}`,
            },
          },
        }}
      >
        <Box id={MENU_SUMMARY_ID} sx={{ px: 2, pt: 1 }}>
          <Typography
            sx={{
              fontSize: 10,
              fontWeight: 700,
              lineHeight: 1.6,
              letterSpacing: 1.5,
              textTransform: "uppercase",
              color: MUTED,
            }}
          >
            {signedInAs}
          </Typography>
          {name && (
            <Typography
              sx={{
                fontSize: 14,
                fontWeight: 700,
                lineHeight: 1.4,
                color: NAVY,
                overflowWrap: "anywhere",
              }}
            >
              {name}
            </Typography>
          )}
          {email && email !== name && (
            <Typography sx={{ ...menuDetail, overflowWrap: "anywhere" }}>{email}</Typography>
          )}
          {providerName && (
            <Typography sx={{ ...menuDetail, mt: 0.75 }}>Signed in with {providerName}</Typography>
          )}
        </Box>
        <Divider sx={{ my: 1 }} />
        <MenuList
          id={MENU_ID}
          aria-label="Account"
          aria-describedby={MENU_SUMMARY_ID}
          autoFocusItem={open}
          onKeyDown={(event) => {
            if (event.key === "Tab") {
              event.preventDefault();
              close();
            }
          }}
        >
          <MenuItem
            onClick={() => {
              close();
              onSignOut();
            }}
          >
            Sign out
          </MenuItem>
        </MenuList>
      </Popover>
    </>
  );
}

SignedIn.propTypes = {
  account: PropTypes.shape({
    name: PropTypes.string.isRequired,
    email: PropTypes.string,
    providerName: PropTypes.string,
  }).isRequired,
  onSignOut: PropTypes.func.isRequired,
};

// The top-right account area: sign-in status in words, plus Sign in or the account menu.
export default function AccountControls() {
  const account = useAccount();
  const signInButton = useRef(null);
  const signOutRequestedAt = useRef(0);

  useEffect(() => {
    const requestedSignOut = Date.now() - signOutRequestedAt.current < FOCUS_HANDOFF_MS;
    if (account.status === "signedOut" && requestedSignOut) signInButton.current?.focus();
  }, [account.status]);

  const handleSignOut = async () => {
    signOutRequestedAt.current = Date.now();
    const { endedSubscriptionLogin } = await signOut();
    if (endedSubscriptionLogin) window.location.href = "/login";
  };

  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-end",
        gap: 1.5,
        minWidth: 0,
        minHeight: 48,
      }}
    >
      {account.status === "loading" && <CheckingSession />}
      {account.status === "signedOut" && <SignedOut buttonRef={signInButton} />}
      {account.status === "signedIn" && <SignedIn account={account} onSignOut={handleSignOut} />}
    </Box>
  );
}
