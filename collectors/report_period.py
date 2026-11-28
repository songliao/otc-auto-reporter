import calendar
import re
from datetime import date, datetime

_WEEK_RE = re.compile(r"^(\d{4})-W(\d{2})$")
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_MONTH_RE = re.compile(r"^\d{4}-\d{2}$")


def parse_date(value: str) -> date:
    if not _DATE_RE.fullmatch(value):
        raise ValueError("日期格式应为 YYYY-MM-DD")
    return datetime.strptime(value, "%Y-%m-%d").date()


def normalize_date(value: str, end: bool = False) -> date:
    if _DATE_RE.fullmatch(value):
        return parse_date(value)
    if not _MONTH_RE.fullmatch(value):
        raise ValueError("日期格式应为 YYYY-MM-DD 或 YYYY-MM")
    year, month = map(int, value.split("-"))
    day = calendar.monthrange(year, month)[1] if end else 1
    return date(year, month, day)


def iso_week(value: date) -> str:
    year, week, _ = value.isocalendar()
    return f"{year}-W{week:02d}"


def week_bounds(week: str) -> tuple[date, date]:
    match = _WEEK_RE.fullmatch(week)
    if not match:
        raise ValueError("周次格式应为 YYYY-Www")
    year, number = map(int, match.groups())
    start = date.fromisocalendar(year, number, 1)
    return start, date.fromordinal(start.toordinal() + 6)


def report_period(week: str, cutoff: date | None = None) -> dict:
    start, end = week_bounds(week)
    cutoff = cutoff or date.today()
    if cutoff < start:
        raise ValueError("截止日期不能早于报告周起始日")
    return {
        "week": week,
        "start": start.isoformat(),
        "end": end.isoformat(),
        "cutoff": min(cutoff, end).isoformat(),
    }
