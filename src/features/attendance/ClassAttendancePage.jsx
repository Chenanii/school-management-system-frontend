import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  Check,
  CheckCheck,
  LoaderCircle,
  UsersRound,
  Camera,
  Download,
  X,
} from "lucide-react";
import { createPortal } from "react-dom";
import {
  downloadAttendanceReport,
  downloadAttendancePerformance,
  downloadStudentQr,
  fetchAttendanceClasses,
  fetchAttendanceMethod,
  fetchAttendanceReport,
  fetchAttendanceSheet,
  fetchAttendanceTerms,
  resolveAttendanceQr,
  saveAttendanceSheet,
} from "./attendanceApi.js";
import AssessmentPopup from "../assessments/AssessmentPopup.jsx";

const MARKS = [
  { value: "PRESENT", label: "Present" },
  { value: "ABSENT", label: "Absent" },
  { value: "LATE", label: "Late" },
  { value: "EXCUSED", label: "Excused" },
];

function todayLocal() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function studentName(student) {
  return [student.firstName, student.middleName, student.lastName]
    .filter(Boolean)
    .join(" ");
}

function className(group) {
  return [group?.classLevel?.name, group?.name].filter(Boolean).join(" · ");
}

export default function ClassAttendancePage({ user, signOut }) {
  const [attendanceMethod, setAttendanceMethod] = useState("QR_SCAN");
  const canDownloadStudentQr =
    attendanceMethod === "QR_SCAN" &&
    ["SUPER_ADMIN", "SCHOOL_ADMIN", "HEADTEACHER", "ACADEMIC_ADMIN"].includes(
      user.role,
    );
  const [terms, setTerms] = useState([]);
  const [termId, setTermId] = useState("");
  const [classGroupId, setClassGroupId] = useState("");
  const [date, setDate] = useState(todayLocal);
  const [classes, setClasses] = useState([]);
  const [visibleClassCount, setVisibleClassCount] = useState(4);
  const [activeAttendanceTab, setActiveAttendanceTab] = useState("overview");
  const [sheet, setSheet] = useState(null);
  const [loadingTerms, setLoadingTerms] = useState(true);
  const [loadingClasses, setLoadingClasses] = useState(false);
  const [loadingSheet, setLoadingSheet] = useState(false);
  const [sheetLoadAttempt, setSheetLoadAttempt] = useState(0);
  const [sheetError, setSheetError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reportRows, setReportRows] = useState([]);
  const [reportGroups, setReportGroups] = useState([]);
  const [reportGroupId, setReportGroupId] = useState("");
  const [reportStudentId, setReportStudentId] = useState("");
  const [reportLoading, setReportLoading] = useState(false);
  const [reportDownloading, setReportDownloading] = useState(false);
  const [scanCode, setScanCode] = useState("");
  const [scanBusy, setScanBusy] = useState(false);
  const [scanErrorPopup, setScanErrorPopup] = useState("");
  const [lastScanned, setLastScanned] = useState(null);
  const [cameraMessage, setCameraMessage] = useState("");
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraRequested, setCameraRequested] = useState(false);
  const [scannerCycle, setScannerCycle] = useState(0);
  const cameraVideo = useRef(null);
  const cameraControls = useRef(null);
  const registerDialog = useRef(null);
  const registerTrigger = useRef(null);
  const closeRegisterRef = useRef(null);
  const cameraStarting = useRef(false);
  const cameraRequestedRef = useRef(cameraRequested);
  const initialAttendance = useRef(null);
  const scannedEnrollments = useRef(new Set());
  const pendingCodes = useRef(new Set());
  const duplicateCooldowns = useRef(new Map());
  const scanErrorTimer = useRef(null);

  useEffect(
    () => () => {
      cameraControls.current?.stop();
      window.clearTimeout(scanErrorTimer.current);
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    fetchAttendanceTerms()
      .then((rows) => {
        if (cancelled) return;
        setTerms(rows);
        const current =
          rows.find(
            (term) => term.status === "OPEN" && term.academicYear?.isCurrent,
          ) ||
          rows.find((term) => term.status === "OPEN") ||
          rows[0];
        if (current) setTermId(current.id);
      })
      .catch((cause) => {
        if (!cancelled) {
          setError(cause.message);
          if (cause.status === 401) signOut();
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingTerms(false);
      });
    return () => {
      cancelled = true;
    };
  }, [signOut]);

  useEffect(() => {
    let cancelled = false;
    fetchAttendanceMethod()
      .then(({ data }) => {
        if (!cancelled) setAttendanceMethod(data.attendanceMethod || "QR_SCAN");
      })
      .catch((cause) => {
        if (!cancelled) {
          setError(cause.message);
          if (cause.status === 401) signOut();
        }
      });
    return () => {
      cancelled = true;
    };
  }, [signOut]);

  useEffect(() => {
    let cancelled = false;
    setClasses([]);
    setClassGroupId("");
    setSheet(null);
    setVisibleClassCount(4);
    if (!termId) return undefined;
    setLoadingClasses(true);
    setError("");
    fetchAttendanceClasses(termId, date)
      .then((result) => {
        if (cancelled) return;
        const rows = result.data || [];
        setClasses(rows);
      })
      .catch((cause) => {
        if (!cancelled) {
          setError(cause.message);
          if (cause.status === 401) signOut();
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingClasses(false);
      });
    return () => {
      cancelled = true;
    };
  }, [termId, date, signOut]);

  useEffect(() => {
    let cancelled = false;
    setSheet(null);
    setSheetError("");
    initialAttendance.current = null;
    if (!termId || !classGroupId || !date) return undefined;
    setLoadingSheet(true);
    setError("");
    fetchAttendanceSheet({ termId, classGroupId, date })
      .then((result) => {
        if (!cancelled) {
          setSheet(result.data);
          initialAttendance.current = result.data.students.map((row) => ({
            enrollmentId: row.enrollmentId,
            status: row.status,
            note: row.note || "",
          }));
        }
      })
      .catch((cause) => {
        if (!cancelled) {
          setSheetError(cause.message);
          if (cause.status === 401) signOut();
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSheet(false);
      });
    return () => {
      cancelled = true;
    };
  }, [termId, classGroupId, date, signOut, sheetLoadAttempt]);

  useEffect(() => {
    if (!classGroupId) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    registerDialog.current?.focus();
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        closeRegisterRef.current?.();
        return;
      }
      if (event.key === "Tab") {
        const dialog = registerDialog.current;
        const focusable = dialog?.querySelectorAll(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
        );
        if (!focusable?.length) {
          event.preventDefault();
          dialog?.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!dialog.contains(document.activeElement)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
      cameraRequestedRef.current = false;
      setCameraRequested(false);
      registerTrigger.current?.focus();
    };
  }, [classGroupId]);

  const markedCount = sheet?.students.filter((row) => row.status).length || 0;
  const canEditAttendance = Boolean(sheet?.canRecord);
  cameraRequestedRef.current = cameraRequested;

  useEffect(() => {
    if (
      classGroupId &&
      sheet &&
      !loadingSheet &&
      canEditAttendance &&
      sheet.term.status === "OPEN" &&
      attendanceMethod === "QR_SCAN"
    )
      document.getElementById("attendance-scan-code")?.focus();
  }, [
    classGroupId,
    sheet?.classGroup?.id,
    sheet?.term?.status,
    loadingSheet,
    canEditAttendance,
    attendanceMethod,
  ]);

  useEffect(() => {
    scannedEnrollments.current = new Set(
      (sheet?.students || [])
        .filter((row) => row.status)
        .map((row) => row.enrollmentId),
    );
  }, [termId, classGroupId, date, sheet?.students]);

  useEffect(() => {
    setLastScanned(null);
  }, [termId, classGroupId, date]);

  useEffect(() => {
    if (
      attendanceMethod !== "QR_SCAN" ||
      !sheet ||
      loadingSheet ||
      !canEditAttendance ||
      sheet.term.status !== "OPEN" ||
      !classGroupId ||
      !cameraRequested
    )
      return undefined;
    startCamera();
    return () => {
      cameraControls.current?.stop();
      cameraControls.current = null;
      setCameraActive(false);
    };
  }, [
    attendanceMethod,
    Boolean(sheet),
    loadingSheet,
    canEditAttendance,
    sheet?.term?.status,
    cameraRequested,
    classGroupId,
    termId,
    date,
    scannerCycle,
  ]);
  const selectedTerm = terms.find((term) => term.id === termId);
  useEffect(() => {
    if (!selectedTerm?.startDate || !selectedTerm?.endDate) return;
    const minDate = selectedTerm.startDate.slice(0, 10);
    const maxDate = [
      todayLocal(),
      selectedTerm.endDate.slice(0, 10),
    ].sort()[0];
    if (date < minDate) setDate(minDate);
    else if (date > maxDate) setDate(maxDate);
  }, [selectedTerm?.id, selectedTerm?.startDate, selectedTerm?.endDate, date]);
  const counts = useMemo(
    () =>
      (sheet?.students || []).reduce(
        (summary, row) => {
          if (row.status) summary[row.status] += 1;
          return summary;
        },
        { PRESENT: 0, ABSENT: 0, LATE: 0, EXCUSED: 0 },
      ),
    [sheet],
  );

  function updateStudent(enrollmentId, key, value) {
    setSheet((current) => ({
      ...current,
      students: current.students.map((row) =>
        row.enrollmentId === enrollmentId ? { ...row, [key]: value } : row,
      ),
    }));
  }

  function hasUnsavedAttendance() {
    if (!sheet || !initialAttendance.current) return false;
    const initial = new Map(
      initialAttendance.current.map((row) => [row.enrollmentId, row]),
    );
    return sheet.students.some((row) => {
      const original = initial.get(row.enrollmentId);
      return (
        !original ||
        row.status !== original.status ||
        (row.note || "") !== original.note
      );
    });
  }

  function closeRegister() {
    if (saving) return;
    if (
      hasUnsavedAttendance() &&
      !window.confirm(
        "You have unsaved attendance changes. Close without saving?",
      )
    )
      return;
    cameraRequestedRef.current = false;
    setCameraRequested(false);
    setClassGroupId("");
    setSheet(null);
  }

  closeRegisterRef.current = closeRegister;

  function markAllPresent() {
    if (
      !sheet ||
      !window.confirm(
        `Mark all ${sheet.students.length} students present? You can still change individual marks before saving.`,
      )
    )
      return;
    setSheet((current) => ({
      ...current,
      students: current.students.map((row) => ({ ...row, status: "PRESENT" })),
    }));
  }

  function showDuplicatePopup(student) {
    const key = student.admissionNumber;
    const now = Date.now();
    if ((duplicateCooldowns.current.get(key) || 0) > now) return;
    duplicateCooldowns.current.set(key, now + 5000);
    setScanErrorPopup(`${studentName(student)} has already been scanned.`);
    window.clearTimeout(scanErrorTimer.current);
    scanErrorTimer.current = window.setTimeout(
      () => setScanErrorPopup(""),
      5000,
    );
  }

  async function markScanned(code) {
    if (!sheet || !canEditAttendance || sheet.term.status !== "OPEN") return;
    const normalizedCode = code.trim();
    if (!normalizedCode || pendingCodes.current.has(normalizedCode)) return;
    const rosterStudent = sheet.students.find(
      (row) => row.student.admissionNumber === normalizedCode,
    );
    if (
      rosterStudent &&
      (rosterStudent.status ||
        scannedEnrollments.current.has(rosterStudent.enrollmentId))
    ) {
      showDuplicatePopup(rosterStudent.student);
      setScanCode("");
      return;
    }
    pendingCodes.current.add(normalizedCode);
    setScanBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await resolveAttendanceQr({
        termId,
        classGroupId,
        date,
        code: normalizedCode,
      });
      const row = sheet.students.find(
        (item) => item.enrollmentId === result.data.enrollmentId,
      );
      if (!row)
        throw new Error(
          "This student is not in the current attendance roster.",
        );
      if (row.status || scannedEnrollments.current.has(row.enrollmentId))
        showDuplicatePopup(row.student);
      else {
        scannedEnrollments.current.add(row.enrollmentId);
        updateStudent(row.enrollmentId, "status", "PRESENT");
        setLastScanned({
          ...row.student,
          status: "PRESENT",
          duplicate: false,
          time: new Date(),
        });
        setNotice(`${studentName(row.student)} marked present.`);
      }
      setScanCode("");
    } catch (cause) {
      setError(cause.message);
      if (cause.status === 401) signOut();
    } finally {
      pendingCodes.current.delete(normalizedCode);
      setScanBusy(false);
    }
  }

  async function startCamera() {
    if (cameraControls.current || cameraStarting.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraMessage(
        "Camera access requires a secure page (HTTPS or localhost) and a browser that supports cameras.",
      );
      return;
    }
    cameraStarting.current = true;
    try {
      setCameraMessage("Requesting camera access…");
      const { BrowserQRCodeReader } = await import("@zxing/browser");
      const reader = new BrowserQRCodeReader();
      let handled = false;
      const controls = await reader.decodeFromConstraints(
        { video: { facingMode: { ideal: "environment" } } },
        cameraVideo.current,
        (result) => {
          if (!result || handled) return;
          const code = result.getText().trim();
          const rosterStudent = sheet?.students.find(
            (row) => row.student.admissionNumber === code,
          );
          if (
            rosterStudent &&
            (rosterStudent.status ||
              scannedEnrollments.current.has(rosterStudent.enrollmentId))
          ) {
            showDuplicatePopup(rosterStudent.student);
            return;
          }
          handled = true;
          controls.stop();
          cameraControls.current = null;
          setCameraActive(false);
          setCameraMessage("");
          markScanned(code).finally(() =>
            setScannerCycle((cycle) => cycle + 1),
          );
        },
      );
      if (!cameraRequestedRef.current) {
        controls.stop();
        return;
      }
      cameraControls.current = controls;
      setCameraActive(true);
      setCameraMessage(
        "Camera active. Hold a student QR code in front of the camera.",
      );
    } catch (cause) {
      cameraControls.current?.stop();
      cameraControls.current = null;
      setCameraActive(false);
      setCameraMessage(
        cause.message ||
          "Could not access the camera. Check the browser camera permission and try again.",
      );
    } finally {
      cameraStarting.current = false;
    }
  }

  async function downloadQr(studentId) {
    try {
      await downloadStudentQr(studentId);
    } catch (cause) {
      setError(cause.message);
      if (cause.status === 401) signOut();
    }
  }

  async function save() {
    if (!sheet || markedCount !== sheet.students.length || !canEditAttendance)
      return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await saveAttendanceSheet({
        termId,
        classGroupId,
        date,
        records: sheet.students.map(({ enrollmentId, status, note }) => ({
          enrollmentId,
          status,
          note,
        })),
      });
      setClasses((current) =>
        current.map((item) =>
          item.classGroupId === classGroupId
            ? {
                ...item,
                attendance: {
                  saved: true,
                  marked: sheet.students.length,
                  total: sheet.students.length,
                  summary: sheet.students.reduce(
                    (summary, row) => {
                      if (row.status) summary[row.status] += 1;
                      return summary;
                    },
                    { PRESENT: 0, ABSENT: 0, LATE: 0, EXCUSED: 0 },
                  ),
                  recordedBy: "You",
                },
              }
            : item,
        ),
      );
      setNotice("Attendance saved for this class and date.");
      initialAttendance.current = sheet.students.map((row) => ({
        enrollmentId: row.enrollmentId,
        status: row.status,
        note: row.note || "",
      }));
      setSheet((current) => ({ ...current, saved: true }));
    } catch (cause) {
      setError(cause.message);
      if (cause.status === 401) signOut();
    } finally {
      setSaving(false);
    }
  }

  const canViewReport = [
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "HEADTEACHER",
    "ACADEMIC_ADMIN",
    "EXAMS_OFFICER",
  ].includes(user.role);
  const reportStudents = reportRows;
  const visibleReportRows = reportStudentId
    ? reportRows.filter((row) => row.studentId === reportStudentId)
    : reportRows;

  useEffect(() => {
    let cancelled = false;
    if (!canViewReport || !termId) return undefined;
    setReportLoading(true);
    fetchAttendanceReport({ termId, classGroupId: reportGroupId || undefined })
      .then((result) => {
        if (!cancelled) {
          setReportRows(result.data.rows || []);
          setReportGroups(result.data.classGroups || []);
          setReportStudentId("");
        }
      })
      .catch((cause) => {
        if (!cancelled) {
          setError(cause.message);
          if (cause.status === 401) signOut();
        }
      })
      .finally(() => {
        if (!cancelled) setReportLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canViewReport, termId, reportGroupId, signOut]);

  async function downloadReport(format) {
    setReportDownloading(true);
    setError("");
    try {
      await downloadAttendanceReport({
        termId,
        classGroupId: reportStudentId ? undefined : reportGroupId || undefined,
        studentId: reportStudentId || undefined,
        format,
      });
    } catch (cause) {
      setError(cause.message);
      if (cause.status === 401) signOut();
    } finally {
      setReportDownloading(false);
    }
  }

  async function downloadPerformance(format) {
    setReportDownloading(true);
    setError("");
    try {
      await downloadAttendancePerformance({ termId, date, format });
    } catch (cause) {
      setError(cause.message);
      if (cause.status === 401) signOut();
    } finally {
      setReportDownloading(false);
    }
  }

  return (
    <>
      <AssessmentPopup message={error} onDismiss={() => setError("")} />
      <AssessmentPopup
        message={notice}
        type="success"
        onDismiss={() => setNotice("")}
      />
      <div className="welcome-row students-welcome">
        <div>
          <p className="eyebrow">Student records</p>
          <h1 className="page-title">
            Class attendance<span className="title-dot">.</span>
          </h1>
          <p className="mt-2 text-sm text-muted">
            Only the currently assigned form tutor can take or edit the daily
            register. Administrators can review attendance and reports.
          </p>
        </div>
      </div>

      <section className="panel attendance-panel">
        <div className="attendance-toolbar">
          <label className="field-label">
            Academic term
            <select
              id="attendance-term"
              className="filter-select"
              value={termId}
              onChange={(event) => {
                setTermId(event.target.value);
                setReportGroupId("");
                setReportStudentId("");
              }}
              disabled={loadingTerms}
            >
              <option value="">
                {loadingTerms ? "Loading terms…" : "Select a term"}
              </option>
              {terms.map((term) => (
                <option key={term.id} value={term.id}>
                  {term.academicYear?.name} · {term.sequence}. {term.name} ·{" "}
                  {term.status.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
          <label className="field-label">
            Attendance date
            <input
              id="attendance-date"
              className="filter-select"
              type="date"
              value={date}
              min={selectedTerm?.startDate?.slice(0, 10)}
              max={
                selectedTerm?.endDate
                  ? [
                      todayLocal(),
                      selectedTerm.endDate.slice(0, 10),
                    ].sort()[0]
                  : todayLocal()
              }
              aria-describedby="attendance-date-help"
              onChange={(event) => {
                setDate(event.target.value);
                setClassGroupId("");
                setNotice("");
              }}
            />
            <span className="attendance-field-help" id="attendance-date-help">
              Choose a date within the selected term, up to today.
            </span>
          </label>
        </div>
        {selectedTerm && selectedTerm.status !== "OPEN" && (
          <div className="attendance-readonly-note">
            The selected term is{" "}
            {selectedTerm.status.replaceAll("_", " ").toLowerCase()}. Attendance
            marking is available only while a term is open. Open it from the
            Terms page.
          </div>
        )}
        {canViewReport && (
          <div
            className="attendance-tabs"
            role="tablist"
            aria-label="Attendance sections"
            onKeyDown={(event) => {
              const tabs = Array.from(
                event.currentTarget.querySelectorAll('[role="tab"]'),
              );
              const currentIndex = tabs.indexOf(event.target);
              let nextIndex;
              if (event.key === "ArrowRight") {
                nextIndex = (currentIndex + 1) % tabs.length;
              } else if (event.key === "ArrowLeft") {
                nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
              } else if (event.key === "Home") {
                nextIndex = 0;
              } else if (event.key === "End") {
                nextIndex = tabs.length - 1;
              } else {
                return;
              }
              event.preventDefault();
              tabs[nextIndex].focus();
              tabs[nextIndex].click();
            }}
          >
            <button
              type="button"
              id="attendance-overview-tab"
              className="attendance-tab"
              role="tab"
              aria-selected={activeAttendanceTab === "overview"}
              aria-controls="attendance-overview-panel"
              tabIndex={activeAttendanceTab === "overview" ? 0 : -1}
              onClick={() => setActiveAttendanceTab("overview")}
            >
              Class register overview
            </button>
            <button
              type="button"
              id="attendance-report-tab"
              className="attendance-tab"
              role="tab"
              aria-selected={activeAttendanceTab === "report"}
              aria-controls="attendance-report-panel"
              tabIndex={activeAttendanceTab === "report" ? 0 : -1}
              onClick={() => setActiveAttendanceTab("report")}
            >
              Attendance report
            </button>
              <button
                type="button"
                id="attendance-performance-tab"
                className="attendance-tab"
                role="tab"
                aria-selected={activeAttendanceTab === "performance"}
                aria-controls="attendance-performance-panel"
                tabIndex={activeAttendanceTab === "performance" ? 0 : -1}
                onClick={() => setActiveAttendanceTab("performance")}
              >
                Tutor performance
              </button>
          </div>
        )}
        {(!canViewReport || activeAttendanceTab === "overview") && (
          <div
            className="attendance-tabpanel"
            role={canViewReport ? "tabpanel" : undefined}
            id={canViewReport ? "attendance-overview-panel" : undefined}
            aria-labelledby={
              canViewReport ? "attendance-overview-tab" : undefined
            }
            tabIndex={canViewReport ? 0 : undefined}
          >
        {loadingClasses && (
          <div className="table-message" role="status" aria-live="polite">
            <LoaderCircle size={18} className="animate-spin" />
            Loading class attendance…
          </div>
        )}
        {!loadingTerms && !termId && (
          <div className="table-message">
            There are no academic terms available for attendance.
          </div>
        )}
        {!loadingClasses && termId && !classes.length && !error && (
          <div className="table-message">
            <UsersRound size={20} />
            No class groups with a form tutor are available for this term.
          </div>
        )}
        {classes.length > 0 && (
          <div className="attendance-overview">
            <div className="attendance-overview-heading">
              <div>
                <strong>Class register overview</strong>
                <span>
                  {classes.filter((item) => item.attendance.saved).length} of{" "}
                  {classes.length} classes taken
                </span>
              </div>
            </div>
            <div className="attendance-class-list" id="attendance-class-list">
              {classes.slice(0, visibleClassCount).map((item) => {
                const summary = item.attendance;
                const selected = classGroupId === item.classGroupId;
                return (
                  <button
                    type="button"
                    className={`attendance-class-card ${selected ? "attendance-class-card-selected" : ""}`}
                    key={item.classGroupId}
                    aria-haspopup="dialog"
                    aria-controls="attendance-register-dialog"
                    aria-pressed={selected}
                    aria-label={`${className(item.classGroup)}, ${summary.saved ? "attendance taken" : "attendance not taken"}, ${item.studentCount} students. ${summary.saved ? "View" : "Open"} register.`}
                    onClick={(event) => {
                      registerTrigger.current = event.currentTarget;
                      setClassGroupId(item.classGroupId);
                      setNotice("");
                    }}
                  >
                    <span className="attendance-class-card-top">
                      <strong>{className(item.classGroup)}</strong>
                      <span
                        className={`attendance-status-badge ${summary.saved ? "attendance-status-badge-taken" : ""}`}
                      >
                        {summary.saved ? "Taken" : "Not taken"}
                      </span>
                    </span>
                    <span className="attendance-class-card-meta">
                      {item.studentCount} students
                    </span>
                    <span className="attendance-class-card-summary">
                      {summary.saved
                        ? `${summary.summary.PRESENT} present · ${summary.summary.ABSENT} absent · ${summary.summary.LATE} late · ${summary.summary.EXCUSED} excused`
                        : "No register saved for this date"}
                    </span>
                    <span className="attendance-class-card-action">
                      {summary.saved ? "View register" : "Open register"}{" "}
                      <span aria-hidden="true">→</span>
                    </span>
                    {summary.saved && (
                      <span className="attendance-class-card-by">
                        Recorded by {summary.recordedBy} · {summary.marked}/
                        {summary.total} marked
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {visibleClassCount < classes.length && (
              <div className="attendance-class-load-more">
                <span role="status" aria-live="polite">
                  Showing {Math.min(visibleClassCount, classes.length)} of{" "}
                  {classes.length} classes
                </span>
                <button
                  type="button"
                  className="secondary-button"
                  aria-controls="attendance-class-list"
                  onClick={() =>
                    setVisibleClassCount((count) => count + 4)
                  }
                >
                  Load more classes
                </button>
              </div>
            )}
          </div>
        )}
          </div>
        )}
        {canViewReport && activeAttendanceTab === "performance" && (
          <div className="attendance-tabpanel attendance-report-panel" id="attendance-performance-panel" role="tabpanel" aria-labelledby="attendance-performance-tab" tabIndex={0}>
            <div className="attendance-report-content">
              <div className="attendance-report-heading">
                <div>
                  <strong>Form tutor attendance-taking</strong>
                  <span>Registers saved through {date || "today"}; weekdays are estimated and do not account for school holidays.</span>
                </div>
                <div className="attendance-report-actions">
                  <button type="button" className="secondary-button" onClick={() => downloadPerformance("pdf")} disabled={reportDownloading || !termId || !date}>
                    {reportDownloading ? "Preparing…" : "Download PDF"}
                  </button>
                  <button type="button" className="secondary-button" onClick={() => downloadPerformance("excel")} disabled={reportDownloading || !termId || !date}>
                    {reportDownloading ? "Preparing…" : "Download Excel"}
                  </button>
                </div>
              </div>
              <div className="attendance-report-table-wrap" role="region" aria-label="Form tutor attendance-taking performance" tabIndex={0}>
                <table className="attendance-report-table">
                  <thead><tr><th>Form tutor</th><th>Class</th><th>Registers saved</th><th>Weekdays elapsed</th><th>Coverage</th></tr></thead>
                  <tbody>
                    {classes.map((item) => {
                      const performance = item.attendancePerformance;
                      return <tr key={item.classGroupId}>
                        <td>{item.teacher.firstName} {item.teacher.lastName}</td>
                        <td>{className(item.classGroup)}</td>
                        <td>{performance.sessionsRecorded}</td>
                        <td>{performance.expectedWeekdays}</td>
                        <td><strong>{performance.coveragePercent}%</strong></td>
                      </tr>;
                    })}
                    {!classes.length && <tr><td colSpan={5} className="attendance-report-empty">No form tutor assignments are available for this term.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
        {canViewReport && (
          activeAttendanceTab === "report" && (
          <div
            className="attendance-tabpanel attendance-report-panel"
            id="attendance-report-panel"
            role="tabpanel"
            aria-labelledby="attendance-report-tab"
            tabIndex={0}
          >
            <div className="attendance-report-content">
              <div className="attendance-report-heading">
                <div>
                  <strong>Term attendance details</strong>
                  <span>
                    Late marks count as present; excused marks are excluded
                    from the attendance percentage.
                  </span>
                </div>
                <div className="attendance-report-actions">
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => downloadReport("pdf")}
                    disabled={
                      reportDownloading ||
                      reportLoading ||
                      !termId ||
                      !reportGroupId
                    }
                  >
                    {reportDownloading ? "Preparing…" : "Download PDF"}
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => downloadReport("excel")}
                    disabled={
                      reportDownloading ||
                      reportLoading ||
                      !termId ||
                      !reportGroupId
                    }
                  >
                    {reportDownloading ? "Preparing…" : "Download Excel"}
                  </button>
                </div>
              </div>
              <div className="attendance-report-filters">
                <label className="field-label">
                  Class group
                  <select
                    className="filter-select"
                    value={reportGroupId}
                    onChange={(event) => {
                      setReportGroupId(event.target.value);
                      setReportStudentId("");
                    }}
                  >
                    <option value="">All class groups</option>
                    {reportGroups.map((group) => (
                      <option key={group.id} value={group.id}>
                        {group.classLevel} · {group.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field-label">
                  Individual student
                  <select
                    className="filter-select"
                    value={reportStudentId}
                    onChange={(event) => setReportStudentId(event.target.value)}
                    disabled={!reportGroupId || reportLoading}
                    aria-describedby="attendance-report-student-help"
                  >
                    <option value="">All students</option>
                    {reportStudents.map((row) => (
                      <option key={row.studentId} value={row.studentId}>
                        {row.studentName} · {row.admissionNumber}
                      </option>
                    ))}
                  </select>
                  <span
                    className="attendance-field-help"
                    id="attendance-report-student-help"
                  >
                    Choose a class group first to filter by student.
                  </span>
                </label>
              </div>
              {reportGroupId ? (
                reportLoading ? (
                  <div
                    className="table-message"
                    role="status"
                    aria-live="polite"
                  >
                    Loading attendance report…
                  </div>
                ) : (
                  <div
                    className="attendance-report-table-wrap"
                    role="region"
                    aria-label="Class attendance report"
                    tabIndex={0}
                  >
                    <table className="attendance-report-table">
                      <thead>
                        <tr>
                          <th scope="col">Student name</th>
                          <th scope="col">Admission number</th>
                          <th scope="col">Class level</th>
                          <th scope="col">Class group</th>
                          <th scope="col">Term</th>
                          <th scope="col">Academic year</th>
                          <th scope="col">Days present</th>
                          <th scope="col">Days absent</th>
                          <th scope="col">Attendance</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleReportRows.map((row) => (
                          <tr key={row.studentId}>
                            <td>{row.studentName}</td>
                            <td>{row.admissionNumber}</td>
                            <td>{row.classLevel}</td>
                            <td>{row.classGroup || "-"}</td>
                            <td>{row.term}</td>
                            <td>{row.academicYear}</td>
                            <td>{row.totalDaysPresent}</td>
                            <td>{row.totalDaysAbsent}</td>
                            <td>{row.percentageAttendance}%</td>
                          </tr>
                        ))}
                        {!visibleReportRows.length && (
                          <tr>
                            <td
                              className="attendance-report-empty"
                              colSpan="9"
                            >
                              {reportRows.length
                                ? "No student matches this selection."
                                : "No attendance report data is available for this term."}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )
              ) : (
                <div className="table-message">
                  Select a class group to view or download its attendance
                  details.
                </div>
              )}
            </div>
          </div>
          )
        )}
        {classGroupId &&
          createPortal(
            <div
              className="modal-backdrop attendance-register-backdrop"
              role="presentation"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) {
                  closeRegister();
                }
              }}
            >
              <section
                className="user-modal attendance-register-modal"
                id="attendance-register-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="attendance-register-title"
                tabIndex={-1}
                ref={registerDialog}
              >
                <div className="modal-heading">
                  <div>
                    <p className="eyebrow">
                      {sheet
                        ? canEditAttendance
                          ? sheet.saved
                            ? "Edit attendance"
                            : "Take attendance"
                          : "Attendance details"
                        : "Attendance register"}
                    </p>
                    <h2 id="attendance-register-title">
                      {sheet
                        ? className(sheet.classGroup)
                        : className(
                            classes.find(
                              (item) => item.classGroupId === classGroupId,
                            )?.classGroup,
                          )}
                    </h2>
                    <p>
                      {date}
                      {sheet
                        ? ` · ${sheet.term.academicYear.name} · ${sheet.term.name}`
                        : ""}
                    </p>
                  </div>
                  <button
                    className="icon-button"
                    type="button"
                    onClick={() => {
                      closeRegister();
                    }}
                    aria-label="Close attendance register"
                    disabled={saving}
                  >
                    <X size={19} />
                  </button>
                </div>
                <div className="attendance-register-modal-body">
                  {loadingSheet ||
                  (!sheet && !sheetError) ||
                  (sheet && sheet.classGroup.id !== classGroupId) ? (
                    <div className="table-message">
                      <LoaderCircle size={18} className="animate-spin" />{" "}
                      Loading class register…
                    </div>
                  ) : sheetError ? (
                    <div className="attendance-register-error" role="alert">
                      <p>{sheetError}</p>
                      <button
                        className="secondary-button"
                        type="button"
                        onClick={() =>
                          setSheetLoadAttempt((attempt) => attempt + 1)
                        }
                      >
                        Try again
                      </button>
                    </div>
                  ) : sheet ? (
                    <>
              <div className="attendance-summary">
                <div>
                  <span className="attendance-class-icon">
                    <CalendarDays size={17} />
                  </span>
                  <div>
                    <strong>{className(sheet.classGroup)}</strong>
                    <span>
                      {sheet.term.academicYear.name} · {sheet.term.name} · Form
                      tutor: {sheet.formTutor.firstName}{" "}
                      {sheet.formTutor.lastName}
                    </span>
                  </div>
                </div>
                <div className="attendance-counts">
                  <span>{counts.PRESENT} present</span>
                  <span>{counts.ABSENT} absent</span>
                  <span>{counts.LATE} late</span>
                  <span>{counts.EXCUSED} excused</span>
                </div>
              </div>
              {!canEditAttendance && (
                <div className="attendance-readonly-note">
                  This register is view-only. Only the currently assigned form
                  tutor can take or edit attendance.
                </div>
              )}
              {sheet.term.status !== "OPEN" && (
                <div className="attendance-readonly-note">
                  Attendance can only be changed while the term is open.
                </div>
              )}
              <div className="attendance-register-heading">
                <span>
                  <strong>{sheet.students.length}</strong> students ·{" "}
                  <strong>{markedCount}</strong> marked ·{" "}
                  <strong>{sheet.students.length - markedCount}</strong>{" "}
                  remaining{" "}
                  {sheet.saved && (
                    <span className="attendance-saved">
                      <Check size={14} /> Saved
                    </span>
                  )}
                </span>
                <div
                  className="attendance-progress"
                  role="progressbar"
                  aria-label="Students marked"
                  aria-valuemin={0}
                  aria-valuemax={Math.max(sheet.students.length, 1)}
                  aria-valuenow={markedCount}
                  aria-valuetext={`${markedCount} of ${sheet.students.length} students marked`}
                >
                  <span
                    style={{
                      width: `${sheet.students.length ? (markedCount / sheet.students.length) * 100 : 0}%`,
                    }}
                  />
                </div>
                <div className="attendance-register-actions">
                  {canEditAttendance && (
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={markAllPresent}
                      disabled={
                        !sheet.students.length ||
                        sheet.term.status !== "OPEN" ||
                        saving
                      }
                    >
                      <CheckCheck size={15} /> Mark all present
                    </button>
                  )}
                  {cameraActive && (
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={() => {
                        cameraRequestedRef.current = false;
                        cameraControls.current?.stop();
                        cameraControls.current = null;
                        setCameraActive(false);
                        setCameraRequested(false);
                        setCameraMessage("Camera stopped.");
                      }}
                    >
                      Stop camera
                    </button>
                  )}
                </div>
              </div>
              {attendanceMethod === "QR_SCAN" &&
                canEditAttendance &&
                sheet.term.status === "OPEN" && (
                  <div className="attendance-scan-panel">
                    <div>
                      <strong>Scan student QR code</strong>
                      <span>
                        Downloaded student codes contain the student admission
                        number. Scanned students are marked present in this
                        register.
                      </span>
                    </div>
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        if (scanCode.trim()) markScanned(scanCode);
                      }}
                    >
                      <input
                        id="attendance-scan-code"
                        autoComplete="off"
                        className="search-input"
                        value={scanCode}
                        onChange={(event) => setScanCode(event.target.value)}
                        placeholder="USB scanner or enter admission number"
                        aria-label="USB scanner input or student admission number"
                      />
                      <button
                        className="secondary-button"
                        type="submit"
                        disabled={scanBusy || !scanCode.trim()}
                      >
                        {scanBusy ? "Checking…" : "Process scan"}
                      </button>
                      {!cameraActive && (
                          <button
                            className="secondary-button"
                            type="button"
                            onClick={() => {
                              cameraRequestedRef.current = true;
                              setCameraRequested(true);
                              startCamera();
                            }}
                            disabled={scanBusy}
                          >
                            <Camera size={15} />{" "}
                          {cameraMessage ? "Retry camera" : "Start camera"}
                        </button>
                      )}
                    </form>
                    {cameraMessage && (
                      <span
                        className="attendance-camera-message"
                        role="status"
                        aria-live="polite"
                      >
                        {cameraMessage}
                      </span>
                    )}
                    <video
                      ref={cameraVideo}
                      className="attendance-camera-preview"
                      style={{ display: cameraActive ? "block" : "none" }}
                      muted
                      playsInline
                    />
                    {scanErrorPopup && (
                      <div
                        className="attendance-scan-toast"
                        role="alert"
                        aria-live="assertive"
                      >
                        {scanErrorPopup}
                      </div>
                    )}
                    {lastScanned && (
                      <div
                        className={`attendance-last-scanned ${lastScanned.duplicate ? "attendance-last-scanned-duplicate" : ""}`}
                        role="status"
                        aria-live="polite"
                      >
                        <span className="attendance-last-scanned-icon">
                          <Check size={18} />
                        </span>
                        <div>
                          <strong>
                            {lastScanned.duplicate
                              ? "Already marked"
                              : "Scanned just now"}
                          </strong>
                          <span>
                            {studentName(lastScanned)} ·{" "}
                            {lastScanned.admissionNumber} · {lastScanned.status}
                          </span>
                        </div>
                        <time>
                          {lastScanned.time.toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                          })}
                        </time>
                      </div>
                    )}
                  </div>
                )}
              {!sheet.students.length ? (
                <div className="table-message">
                  No active students are enrolled in this class for the selected
                  term.
                </div>
              ) : (
                <div className="attendance-list" role="list" aria-label="Students in attendance register">
                  {sheet.students.map((row, index) => (
                    <div
                      className={`attendance-row ${canDownloadStudentQr ? "" : "attendance-row-no-qr"}`}
                      key={row.enrollmentId}
                      role="listitem"
                    >
                      <span className="attendance-row-number">{index + 1}</span>
                      <div className="attendance-student">
                        <strong>{studentName(row.student)}</strong>
                        <span>{row.student.admissionNumber}</span>
                      </div>
                      {canDownloadStudentQr && (
                        <button
                          className="attendance-qr-download"
                          type="button"
                          onClick={() => downloadQr(row.student.id)}
                          title={`Download ${studentName(row.student)} QR code`}
                          aria-label={`Download QR code for ${studentName(row.student)}`}
                        >
                          <Download size={15} /> QR
                        </button>
                      )}
                      <select
                        className={`filter-select attendance-status-select ${row.status ? `attendance-status-${row.status.toLowerCase()}` : ""}`}
                        value={row.status || ""}
                        onChange={(event) =>
                          updateStudent(
                            row.enrollmentId,
                            "status",
                            event.target.value,
                          )
                        }
                        disabled={
                          !canEditAttendance || sheet.term.status !== "OPEN"
                        }
                        title={
                          !canEditAttendance
                            ? "Only the currently assigned form tutor can mark attendance."
                            : sheet.term.status !== "OPEN"
                              ? "Attendance can only be changed while the term is open."
                              : undefined
                        }
                        aria-label={`Attendance for ${studentName(row.student)}`}
                        aria-required={
                          canEditAttendance && sheet.term.status === "OPEN"
                        }
                      >
                        <option value="">Mark attendance</option>
                        {MARKS.map((mark) => (
                          <option key={mark.value} value={mark.value}>
                            {mark.label}
                          </option>
                        ))}
                      </select>
                      <input
                        className="search-input attendance-note"
                        value={row.note || ""}
                        onChange={(event) =>
                          updateStudent(
                            row.enrollmentId,
                            "note",
                            event.target.value,
                          )
                        }
                        placeholder="Note (optional)"
                        maxLength={300}
                        aria-label={`Note for ${studentName(row.student)}`}
                        disabled={
                          !canEditAttendance || sheet.term.status !== "OPEN"
                        }
                      />
                    </div>
                  ))}
                </div>
              )}
              {canEditAttendance && (
                <div className="attendance-footer">
                  <span>
                    {saving
                      ? "Saving attendance…"
                      : sheet.saved
                      ? "You can update this register while the term is open."
                      : markedCount === sheet.students.length
                        ? "All students are marked and ready to save."
                        : `Mark ${sheet.students.length - markedCount} more student${sheet.students.length - markedCount === 1 ? "" : "s"} to save.`}
                  </span>
                  <button
                    className="primary-button"
                    type="button"
                    onClick={save}
                    disabled={
                      saving ||
                      !sheet.students.length ||
                      markedCount !== sheet.students.length ||
                      sheet.term.status !== "OPEN"
                    }
                  >
                    {saving ? (
                      <LoaderCircle size={16} className="animate-spin" />
                    ) : (
                      <Check size={16} />
                    )}
                    {saving
                      ? "Saving…"
                      : sheet.saved
                        ? "Update attendance"
                        : "Save attendance"}
                  </button>
                  <button
                    className="secondary-button attendance-close-button"
                    type="button"
                    onClick={closeRegister}
                    disabled={saving}
                  >
                    Close
                  </button>
                </div>
              )}
              {!canEditAttendance && (
                <div className="attendance-footer attendance-readonly-footer">
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={closeRegister}
                  >
                    Close
                  </button>
                </div>
              )}
                    </>
                  ) : null}
                </div>
              </section>
            </div>,
            document.body,
          )}
      </section>
    </>
  );
}
