import React, { useEffect } from 'react';
import confetti from 'canvas-confetti';
import { Award, Printer, X, ShieldCheck, CheckCircle } from 'lucide-react';
import { CertificateData } from '../../types';

interface NoDuesCertificateModalProps {
  isOpen: boolean;
  onClose: () => void;
  certificate: CertificateData | null;
}

export const NoDuesCertificateModal: React.FC<NoDuesCertificateModalProps> = ({
  isOpen,
  onClose,
  certificate,
}) => {
  useEffect(() => {
    if (isOpen && certificate) {
      confetti({
        particleCount: 80,
        spread: 70,
        origin: { y: 0.6 }
      });
    }
  }, [isOpen, certificate]);

  if (!isOpen || !certificate) return null;

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl overflow-hidden flex flex-col max-h-[92vh]">
        
        {/* Controls Bar */}
        <div className="px-6 py-3.5 bg-slate-900 text-white flex items-center justify-between print:hidden">
          <div className="flex items-center gap-2">
            <Award className="w-5 h-5 text-amber-400" />
            <span className="font-semibold text-sm">Official Academic No Dues Clearance Certificate</span>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={handlePrint}
              className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
            >
              <Printer className="w-4 h-4" /> Print / Save PDF
            </button>
            <button onClick={onClose} className="text-slate-400 hover:text-white p-1">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable Certificate Body */}
        <div className="p-8 sm:p-12 overflow-y-auto flex-1 bg-gradient-to-b from-white to-slate-50/50 print:p-0">
          <div className="border-8 border-double border-slate-300 p-8 sm:p-10 rounded-xl relative bg-white shadow-xs">
            
            {/* Watermark seal in background */}
            <div className="absolute inset-0 flex items-center justify-center opacity-4 pointer-events-none">
              <ShieldCheck className="w-96 h-96 text-slate-900" />
            </div>

            {/* Institution Header */}
            <div className="text-center space-y-1 mb-8">
              <div className="w-14 h-14 bg-blue-900 text-white rounded-2xl flex items-center justify-center mx-auto mb-2 shadow-md">
                <Award className="w-8 h-8 text-amber-300" />
              </div>
              <h2 className="text-xl sm:text-2xl font-black uppercase tracking-wider text-slate-900">
                Institute of Technology & Engineering
              </h2>
              <p className="text-xs text-slate-500 font-medium">Affiliated to State Technical University | ISO 9001:2015 Certified</p>
              <div className="h-0.5 w-32 bg-amber-500 mx-auto mt-2"></div>
            </div>

            {/* Certificate Title */}
            <div className="text-center my-6">
              <span className="text-xs font-bold text-blue-900 uppercase tracking-widest bg-blue-50 px-3 py-1 rounded-full border border-blue-200">
                Official Document
              </span>
              <h1 className="text-2xl sm:text-3xl font-serif font-bold text-slate-800 mt-2">
                No Dues Clearance Certificate
              </h1>
              <p className="text-xs text-slate-500 mt-1 font-mono">
                Certificate ID: <strong className="text-slate-800">{certificate.certificateNumber}</strong>
              </p>
            </div>

            {/* Statement */}
            <div className="my-8 text-center text-sm leading-relaxed text-slate-700 max-w-xl mx-auto space-y-4">
              <p>
                This is to officially certify that student{' '}
                <strong className="text-slate-900 font-semibold underline decoration-blue-500 underline-offset-4">
                  {certificate.studentName}
                </strong>
                , bearing Roll Number{' '}
                <strong className="text-slate-900 font-semibold font-mono bg-slate-100 px-2 py-0.5 rounded">
                  {certificate.rollNumber}
                </strong>
                , of Department of{' '}
                <strong className="text-slate-900 font-semibold">{certificate.departmentName}</strong>,{' '}
                {certificate.semesterName} (Academic Session {certificate.sessionName}) has fulfilled all institutional academic requirements.
              </p>
              <p className="text-xs text-slate-600">
                The student has satisfied the mandatory lecture attendance standards, completed all mid-semester internal assessments (MST), and successfully submitted all required course assignments across all <strong>{certificate.totalSubjectsCount} enrolled subjects</strong>.
              </p>
            </div>

            {/* Clearance Stamp Badge */}
            <div className="flex justify-center my-6">
              <div className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-emerald-50 border-2 border-emerald-500 text-emerald-800 shadow-xs">
                <CheckCircle className="w-5 h-5 text-emerald-600" />
                <span className="font-extrabold text-sm tracking-wide uppercase">100% Academic No Dues Cleared</span>
              </div>
            </div>

            {/* Signatures & Verification */}
            <div className="grid grid-cols-3 items-end pt-12 text-center text-xs text-slate-600 border-t border-slate-200 mt-8">
              <div>
                <p className="font-mono text-slate-400">Date of Issue</p>
                <p className="font-semibold text-slate-800 mt-1">{certificate.generatedDate}</p>
              </div>

              <div>
                <div className="w-20 h-20 rounded-full border-2 border-blue-900/30 mx-auto flex items-center justify-center text-[10px] uppercase font-bold text-blue-900 tracking-tighter rotate-[-12deg] bg-blue-50/50">
                  ERP Verified
                </div>
                <p className="text-[10px] text-slate-400 mt-1 font-mono">Code: {certificate.verificationCode}</p>
              </div>

              <div>
                <p className="font-script text-lg text-slate-800 italic">Dr. Amit Sharma</p>
                <div className="w-28 h-0.5 bg-slate-400 mx-auto my-1"></div>
                <p className="font-bold text-slate-800">Head of Department</p>
                <p className="text-[11px] text-slate-400">Academic Affairs & Clearance</p>
              </div>
            </div>

          </div>
        </div>

      </div>
    </div>
  );
};

export default NoDuesCertificateModal;
