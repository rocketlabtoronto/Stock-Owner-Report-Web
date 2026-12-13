import { useEffect, useId, useState } from "react";
import PropTypes from "prop-types";
import {
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogContent,
  FormControl,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { isBalanceSheetTag, loadFinancialHistory } from "./financialHistory";

const dateLabel = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
const axis = { fill: "#516173", fontSize: 11 };
const blue = "#165caf";

function HistoryPlot({ points, unit, title, periodLabel }) {
  const shares = unit === "shares";
  const number = new Intl.NumberFormat("en-US", {
    ...(shares ? {} : { style: "currency", currency: unit }),
    minimumFractionDigits: 0,
    maximumFractionDigits: 20,
  });
  const ticks = points.map(({ time }) => time);
  const single = ticks.length === 1;
  const year = (time) => new Date(time).getUTCFullYear();
  const showMonths = new Set(ticks.map(year)).size !== ticks.length;
  const shortDate = new Intl.DateTimeFormat("en-US", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });
  return (
    <Box component="figure" sx={{ m: 0, mt: 2.5 }}>
      <Typography
        component="figcaption"
        sx={{ fontSize: 12, fontWeight: 600, color: "#36485c", mb: 1 }}
      >
        {shares ? "Shares outstanding" : `Company total (${unit})`}
      </Typography>
      <Box sx={{ width: "100%", height: { xs: 228, sm: 306 }, fontVariantNumeric: "tabular-nums" }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={points}
            margin={{ left: 0, right: 22, top: 10, bottom: 4 }}
            accessibilityLayer
            title={`${title} by reporting date`}
          >
            <CartesianGrid vertical={false} stroke="#e1e7ed" />
            <XAxis
              type="number"
              scale="time"
              dataKey="time"
              ticks={ticks}
              domain={single ? [ticks[0] - 86400000, ticks[0] + 86400000] : ["dataMin", "dataMax"]}
              tickFormatter={showMonths ? (time) => shortDate.format(time) : year}
              interval="preserveStartEnd"
              minTickGap={18}
              tickMargin={9}
              tick={axis}
              tickLine={false}
              axisLine={{ stroke: "#bfccd8" }}
            />
            <YAxis
              domain={["auto", "auto"]}
              width={58}
              tickCount={5}
              tickFormatter={(value) => compact.format(value)}
              tick={axis}
              tickMargin={8}
              tickLine={false}
              axisLine={false}
            />
            <Tooltip
              labelFormatter={(time) => dateLabel.format(time)}
              formatter={(_, __, item) => [
                number.format(item.payload.exact),
                shares ? "Shares" : unit,
              ]}
              cursor={{ stroke: "#a9bace", strokeDasharray: "3 3" }}
              contentStyle={{ border: "1px solid #ccd7e2", borderRadius: 4, fontSize: 12 }}
              isAnimationActive={false}
            />
            <Line
              type="monotoneX"
              dataKey="value"
              stroke={blue}
              strokeWidth={2.5}
              dot={{ r: 3, fill: "#fff", strokeWidth: 2 }}
              activeDot={{ r: 5 }}
              connectNulls={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </Box>
      <Typography align="center" sx={{ color: "#516173", fontSize: 12 }}>
        {periodLabel}
      </Typography>
    </Box>
  );
}

HistoryPlot.propTypes = {
  points: PropTypes.array.isRequired,
  unit: PropTypes.string.isRequired,
  title: PropTypes.string.isRequired,
  periodLabel: PropTypes.string.isRequired,
};

export default function FinancialHistoryDialog({ selection, onClose }) {
  const heading = useId();
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const { company, exchange, tag, title } = selection;
  const snapshot = isBalanceSheetTag(tag);
  const [periodType, setPeriodType] = useState(snapshot ? "all" : "annual");
  const periodName = periodType === "all" ? "snapshot" : periodType;
  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    loadFinancialHistory({ ...selection, periodType }, controller.signal).then(
      (series) => {
        if (!controller.signal.aborted) setResult({ series });
      },
      (error) => {
        if (!controller.signal.aborted) setResult({ error });
      }
    );
    return () => controller.abort();
  }, [selection, attempt, periodType]);
  return (
    <Dialog
      open
      onClose={onClose}
      aria-labelledby={heading}
      maxWidth="md"
      fullWidth
      PaperProps={{
        sx: {
          width: { xs: "calc(100% - 24px)", sm: "100%" },
          m: { xs: 1.5, sm: 4 },
          maxWidth: 760,
          bgcolor: "#fff",
        },
      }}
    >
      <Box
        sx={{
          px: { xs: 2, sm: 3 },
          pt: 2.5,
          pb: 2,
          borderBottom: "1px solid #e1e7ed",
          display: "flex",
          justifyContent: "space-between",
          gap: 1,
        }}
      >
        <Box>
          <Typography
            component="h2"
            id={heading}
            sx={{ fontSize: { xs: 20, sm: 24 }, fontWeight: 650, color: "#0d1b2a" }}
          >
            {title}
          </Typography>
          <Typography sx={{ mt: 0.5, fontSize: 14, color: "#516173" }}>{company}</Typography>
        </Box>
        <IconButton
          onClick={onClose}
          aria-label="Close historical chart"
          sx={{ alignSelf: "flex-start" }}
        >
          <CloseIcon />
        </IconButton>
      </Box>
      <DialogContent sx={{ px: { xs: 2, sm: 3 }, pb: 2.5 }}>
        {exchange === "US" && (
          <FormControl size="small" sx={{ mt: 2, minWidth: 170 }}>
            <InputLabel id={`${heading}-period`}>Reporting period</InputLabel>
            <Select labelId={`${heading}-period`} label="Reporting period" value={periodType}
              onChange={(event) => setPeriodType(event.target.value)}>
              {snapshot && <MenuItem value="all">All snapshots</MenuItem>}
              <MenuItem value="annual">Annual</MenuItem>
              <MenuItem value="quarterly">Quarterly</MenuItem>
              {!snapshot && <MenuItem value="cumulative">Year to date</MenuItem>}
              {!snapshot && <MenuItem value="ttm">Trailing twelve months</MenuItem>}
              <MenuItem value="unknown">Unclassified</MenuItem>
            </Select>
          </FormControl>
        )}
        {!result || result.error || !result.series.length ? (
          <Box
            role={result?.error ? "alert" : "status"}
            sx={{
              minHeight: 220,
              display: "grid",
              alignContent: "center",
              justifyItems: "center",
              gap: 1.5,
              textAlign: "center",
            }}
          >
            {!result && <CircularProgress size={24} aria-label="Loading chart" />}
            <Typography variant="body2">
              {!result
                ? `Loading ${periodName} history...`
                : result.error
                ? "Could not load this company's history."
                : `No ${periodName} values are available for this metric.`}
            </Typography>
            {result?.error && <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}
          </Box>
        ) : (
          <>
            {result.series.some(({ points }) => points.some(({ sourceWarning }) => sourceWarning)) && (
              <Typography role="status" sx={{ color: "#8a4b00", fontSize: 12, mt: 2 }}>
                Some statements have source warnings: SimFin reported a failed value check or excluded them from bulk downloads.
              </Typography>
            )}
            {result.series.map(({ unit, points }) => (
              <HistoryPlot key={unit} points={points} unit={unit} title={title}
                periodLabel={snapshot ? "Reporting date" : "Period end"} />
            ))}
            <Typography
              sx={{
                pt: 1.5,
                mt: 2,
                borderTop: "1px solid #e1e7ed",
                fontSize: 12,
                color: "#516173",
              }}
            >
              {exchange === "TSX" && tag === "SharesOutstanding"
                ? "Estimated for each period from market capitalization divided by share price. Source: Atlantis Data Solutions."
                : `${snapshot ? "Company balance sheet snapshots" : `${periodName[0].toUpperCase()}${periodName.slice(1)} company figures`}, not prorated to your holding.`}
            </Typography>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

FinancialHistoryDialog.propTypes = {
  selection: PropTypes.shape({
    company: PropTypes.string.isRequired,
    ticker: PropTypes.string.isRequired,
    exchange: PropTypes.string.isRequired,
    tag: PropTypes.string.isRequired,
    title: PropTypes.string.isRequired,
  }).isRequired,
  onClose: PropTypes.func.isRequired,
};
