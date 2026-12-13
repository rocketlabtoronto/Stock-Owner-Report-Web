import { useId, useMemo, useState } from "react";
import PropTypes from "prop-types";
import { Box, Button, Popover, Typography } from "@mui/material";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import { describeReportingPeriod, formatReportingDate, groupReportingDates } from "./reportingPeriodModel";

const NAVY = "#0d1b2a";
const MUTED = "#4b5563";
const BORDER = "#d6d9de";
const RULE = "#f0f2f5";

function ReportingDate({ date }) {
  return (
    <Box
      component="time"
      dateTime={date}
      sx={{ fontWeight: 600, color: NAVY, whiteSpace: "nowrap" }}
    >
      {formatReportingDate(date)}
    </Box>
  );
}

ReportingDate.propTypes = { date: PropTypes.string.isRequired };

// The statement's dateline, beside the account tabs. It is derived from the figures on screen,
// so it changes with the account, a reload, or an edited share count.
export default function ReportingPeriod({ rows, periodType, showBreakdown = true }) {
  const [anchor, setAnchor] = useState(null);
  const popoverId = useId();
  const titleId = useId();
  const groups = useMemo(() => groupReportingDates(rows), [rows]);
  const period = describeReportingPeriod(groups, periodType);
  if (!period) return null;

  const instant = periodType === "instant";
  const canShowBreakdown = showBreakdown && groups.length > 1;
  const open = canShowBreakdown && Boolean(anchor);
  const [from, to] = period.dates;

  return (
    <Box
      sx={{
        ml: { xs: 0, md: "auto" },
        minWidth: 0,
        minHeight: 34,
        display: "flex",
        alignItems: "center",
        justifyContent: { xs: "flex-start", md: "flex-end" },
        flexWrap: "wrap",
        columnGap: 0.5,
      }}
    >
      <Typography
        data-testid="reporting-period"
        sx={{
          fontSize: 13,
          lineHeight: 1.4,
          color: MUTED,
          textAlign: { xs: "left", md: "right" },
        }}
      >
        {period.lead} <ReportingDate date={from} />
        {to && (
          <>
            {" and "}
            <ReportingDate date={to} />
          </>
        )}
      </Typography>
      {canShowBreakdown && (
        <Button
          size="small"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? popoverId : undefined}
          onClick={(event) => setAnchor(event.currentTarget)}
          endIcon={
            <KeyboardArrowDownIcon sx={{ transform: open ? "rotate(180deg)" : undefined }} />
          }
          sx={{
            color: MUTED,
            fontSize: 12,
            px: 1,
            py: 0.5,
            whiteSpace: "nowrap",
            "&:focus-visible": { outline: "2px solid currentColor" },
          }}
        >
          Dates by company
        </Button>
      )}
      <Popover
        id={popoverId}
        open={open}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{
          paper: {
            role: "dialog",
            "aria-labelledby": titleId,
            sx: {
              mt: 0.5,
              width: "min(420px, calc(100vw - 32px))",
              maxHeight: "min(440px, calc(100vh - 160px))",
              p: 0,
              backgroundColor: "#ffffff",
              borderRadius: 0,
              border: `1px solid ${BORDER}`,
              boxShadow: "0 8px 24px rgba(13, 27, 42, 0.12)",
            },
          },
        }}
      >
        <Typography
          id={titleId}
          component="h2"
          sx={{ px: 2, pt: 1.5, pb: 1, fontSize: 13, fontWeight: 700, color: NAVY }}
        >
          {instant ? "Balance sheet date by company" : "Fiscal year-end by company"}
        </Typography>
        <Box component="dl" sx={{ m: 0 }}>
          {groups.map(({ date, companies }) => (
            <Box
              key={date}
              sx={{
                display: "grid",
                gridTemplateColumns: "8.5rem minmax(0, 1fr)",
                columnGap: 1.5,
                px: 2,
                py: 1,
                borderTop: `1px solid ${RULE}`,
              }}
            >
              <Box component="dt" sx={{ fontSize: 12, lineHeight: 1.5 }}>
                <ReportingDate date={date} />
              </Box>
              <Box component="dd" sx={{ m: 0 }}>
                <Box component="ul" sx={{ m: 0, p: 0, listStyle: "none" }}>
                  {companies.map(({ name, lines }) => (
                    <Box
                      component="li"
                      key={`${name}${lines?.join() ?? ""}`}
                      sx={{ fontSize: 12, lineHeight: 1.5, color: "#374151", overflowWrap: "anywhere" }}
                    >
                      {name}
                      {lines && (
                        <Box component="span" sx={{ display: "block", fontSize: 11.5, color: "#6b7280" }}>
                          {lines.join(", ")} only
                        </Box>
                      )}
                    </Box>
                  ))}
                </Box>
              </Box>
            </Box>
          ))}
        </Box>
        <Typography
          sx={{
            px: 2,
            py: 1.25,
            borderTop: `1px solid ${RULE}`,
            fontSize: 11.5,
            lineHeight: 1.5,
            color: "#6b7280",
          }}
        >
          {instant
            ? "Each figure is the company's latest reported balance sheet snapshot. Where dates differ, the Total adds positions at different dates."
            : "Each figure is the company's latest annual amount. Where fiscal years differ, the Total adds figures from different years."}
        </Typography>
      </Popover>
    </Box>
  );
}

ReportingPeriod.propTypes = {
  rows: PropTypes.arrayOf(PropTypes.object).isRequired,
  periodType: PropTypes.oneOf(["instant", "duration"]).isRequired,
  showBreakdown: PropTypes.bool,
};
