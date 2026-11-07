import React, { useState, useRef } from 'react';
import { Upload, FileSpreadsheet, CheckCircle2, AlertCircle, AlertTriangle, ArrowRight, ArrowLeft, X } from 'lucide-react';
import api from '../../api/client';

interface ExcelUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  type: 'attendance' | 'students';
  title?: string;
  onSuccess?: () => void;
}

export const ExcelUploadModal: React.FC<ExcelUploadModalProps> = ({
  isOpen,
  onClose,
  type,
  title = type === 'attendance' ? 'Upload Attendance (Excel)' : 'Upload Students (Excel)',
  onSuccess,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [validationResult, setValidationResult] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [commitMessage, setCommitMessage] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const handleFileSelect = async (file: File) => {
    setSelectedFile(file);
    setErrorMsg('');
    setLoading(true);

    try {
      let res;
      if (type === 'attendance') {
        res = await api.excel.validateAttendance(file);
      } else {
        res = await api.excel.validateStudents(file);
      }

      if (res.error) {
        setErrorMsg(res.error);
      } else {
        setValidationResult(res);
        setStep(2);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to process file');
    } finally {
      setLoading(false);
    }
  };

  const handleCommit = async () => {
    if (!validationResult || !validationResult.rows) return;
    setLoading(true);
    setErrorMsg('');

    try {
      const validRows = validationResult.rows.filter((r: any) => r.isValid);
      let res;
      if (type === 'attendance') {
        res = await api.excel.commitAttendance(validRows);
      } else {
        res = await api.excel.commitStudents(validRows);
      }

      setCommitMessage(res.message || 'Import completed successfully!');
      setStep(3);
      if (onSuccess) onSuccess();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to commit records to database');
    } finally {
      setLoading(false);
    }
  };

  const reset = () => {
    setStep(1);
    setSelectedFile(null);
    setValidationResult(null);
    setCommitMessage('');
    setErrorMsg('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden animate-fade-in">
        
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div>
            <h3 className="text-base font-bold text-slate-900">{title}</h3>
            <p className="text-xs text-slate-500">
              {type === 'attendance' ? 'Bulk mark lecture attendance via spreadsheet' : 'Batch enroll student database records'}
            </p>
          </div>
          <button onClick={reset} className="text-slate-400 hover:text-slate-600 p-1 rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Stepper Wizard Indicator */}
        <div className="px-8 py-3 bg-white border-b border-slate-100 flex items-center justify-center gap-8">
          <div className="flex items-center gap-2">
            <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
              step >= 1 ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500'
            }`}>1</div>
            <span className={`text-xs font-semibold ${step >= 1 ? 'text-blue-600' : 'text-slate-400'}`}>Upload File</span>
          </div>
          <div className="w-12 h-0.5 bg-slate-200"></div>
          <div className="flex items-center gap-2">
            <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
              step >= 2 ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500'
            }`}>2</div>
            <span className={`text-xs font-semibold ${step >= 2 ? 'text-blue-600' : 'text-slate-400'}`}>Preview & Validate</span>
          </div>
          <div className="w-12 h-0.5 bg-slate-200"></div>
          <div className="flex items-center gap-2">
            <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
              step === 3 ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'
            }`}>3</div>
            <span className={`text-xs font-semibold ${step === 3 ? 'text-emerald-600' : 'text-slate-400'}`}>Import Success</span>
          </div>
        </div>

        {/* Error Alert if any */}
        {errorMsg && (
          <div className="mx-6 mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 flex items-center gap-2 text-rose-700 text-xs">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Content Body */}
        <div className="p-6 overflow-y-auto flex-1">
          {/* STEP 1: Upload */}
          {step === 1 && (
            <div className="space-y-4">
              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (e.dataTransfer.files?.[0]) handleFileSelect(e.dataTransfer.files[0]);
                }}
                className="border-2 border-dashed border-slate-200 hover:border-blue-400 rounded-xl p-10 flex flex-col items-center justify-center cursor-pointer transition-colors bg-slate-50/50 hover:bg-blue-50/20"
              >
                <div className="w-14 h-14 bg-emerald-100 rounded-2xl flex items-center justify-center text-emerald-600 mb-3">
                  <FileSpreadsheet className="w-7 h-7" />
                </div>
                <h4 className="text-sm font-semibold text-slate-800">Drag & drop Excel file here</h4>
                <p className="text-xs text-slate-400 mt-1">or <span className="text-blue-600 font-semibold underline">Click to upload</span></p>
                <p className="text-[11px] text-slate-400 mt-3">Supported formats: .xlsx, .xls</p>
                <input
                  type="file"
                  ref={fileInputRef}
                  accept=".xlsx, .xls, .csv"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.[0]) handleFileSelect(e.target.files[0]);
                  }}
                />
              </div>

              <div className="flex items-center justify-between text-xs pt-2">
                <span className="text-slate-500">Need the official format?</span>
                <button
                  onClick={() => api.excel.downloadTemplate(type)}
                  className="text-blue-600 font-semibold hover:underline flex items-center gap-1"
                >
                  <Upload className="w-3.5 h-3.5 rotate-180" />
                  Download Sample Template (.xlsx)
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: Preview & Validate */}
          {step === 2 && validationResult && (
            <div className="space-y-4">
              {/* Stat Counters */}
              <div className="grid grid-cols-4 gap-3">
                <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 text-center">
                  <p className="text-xs text-slate-500 font-medium">Total Rows</p>
                  <p className="text-xl font-bold text-slate-800">{validationResult.totalRows}</p>
                </div>
                <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50 text-center">
                  <p className="text-xs text-emerald-700 font-medium">Valid Rows</p>
                  <p className="text-xl font-bold text-emerald-800">{validationResult.validRows}</p>
                </div>
                <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-center">
                  <p className="text-xs text-rose-700 font-medium">Error Rows</p>
                  <p className="text-xl font-bold text-rose-800">{validationResult.errorRows}</p>
                </div>
                <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-center">
                  <p className="text-xs text-amber-700 font-medium">Duplicate Rows</p>
                  <p className="text-xl font-bold text-amber-800">{validationResult.duplicateRows}</p>
                </div>
              </div>

              {/* Rows Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden max-h-[300px] overflow-y-auto">
                <table className="erp-table">
                  <thead>
                    <tr>
                      <th className="w-12">#</th>
                      <th>Roll No</th>
                      <th>Name</th>
                      <th>Subject / Sec</th>
                      <th>Status</th>
                      <th>Validation Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {validationResult.rows.map((r: any, idx: number) => (
                      <tr key={idx} className={r.isValid ? '' : 'bg-rose-50/50'}>
                        <td className="font-mono text-xs text-slate-400">{r.rowNumber}</td>
                        <td className="font-medium text-slate-800">{r.rollNumber || '-'}</td>
                        <td>{r.studentName || r.fullName || '-'}</td>
                        <td>
                          {type === 'attendance'
                            ? `${r.subjectCode || ''} (Sec ${r.sectionName || ''})`
                            : `Sec ${r.sectionName || ''} / Sem ${r.semesterId || ''}`}
                        </td>
                        <td>
                          {r.isValid ? (
                            <span className="badge-cleared">Valid</span>
                          ) : (
                            <span className="badge-extra">Invalid</span>
                          )}
                        </td>
                        <td className="text-xs">
                          {r.isValid ? (
                            <span className="text-emerald-600 font-medium">Ready for commit</span>
                          ) : (
                            <span className="text-rose-600 font-medium">{r.errors.join(', ')}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* STEP 3: Success Confirmation */}
          {step === 3 && (
            <div className="py-8 text-center space-y-4">
              <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <h4 className="text-lg font-bold text-slate-900">Data Imported Successfully!</h4>
              <p className="text-sm text-slate-600 max-w-md mx-auto">{commitMessage}</p>
              <div className="pt-2">
                <button
                  onClick={reset}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl text-sm transition-colors"
                >
                  Done & Refresh Roster
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer Controls */}
        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between">
          {step === 1 && (
            <>
              <button onClick={reset} className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold hover:bg-slate-100">
                Cancel
              </button>
              <span className="text-xs text-slate-400">Select an Excel file to proceed</span>
            </>
          )}

          {step === 2 && (
            <>
              <button
                onClick={() => setStep(1)}
                className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold hover:bg-slate-100 flex items-center gap-1.5"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back
              </button>
              <button
                onClick={handleCommit}
                disabled={loading || validationResult.validRows === 0}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-semibold flex items-center gap-2 shadow-xs transition-colors"
              >
                {loading ? 'Importing Transactions...' : `Import ${validationResult.validRows} Valid Records`}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {step === 3 && (
            <div className="w-full flex justify-end">
              <button onClick={reset} className="px-4 py-2 bg-slate-800 text-white rounded-xl text-xs font-semibold">
                Close
              </button>
            </div>
          )}
        </div>

      </div>
    </div>
  );
};

export default ExcelUploadModal;
