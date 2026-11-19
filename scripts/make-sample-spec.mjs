// Writes two versions of a made-up client spec to samples/ (for demos and tests):
//   samples/atlas-clinic-spec-v1.pdf and samples/atlas-clinic-spec-v2.pdf
// "Atlas Clinic" is fictional. Never use a real client's spec for a demo.
import { mkdirSync, writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const v1 = {
  title: 'Atlas Clinic: patient booking app',
  subtitle: 'Functional specification, version 1.0',
  sections: [
    {
      heading: '1. Purpose',
      paragraphs: [
        'Atlas Clinic is a group of three medical practices. Patients book appointments with a doctor from a mobile app and a website. The front desk manages the calendars from a back office. This document describes what the first release must do.',
      ],
    },
    {
      heading: '2. Accounts and login',
      reqs: [
        ['F-01', 'Sign up with email', 'A patient creates an account with first name, last name, email, phone number and a password of at least 10 characters.'],
        ['RG-01.1', 'Email confirmation', 'The account is active only after the patient clicks the link sent by email. The link expires after 24 hours.'],
        ['F-02', 'Log in and log out', 'A patient logs in with email and password and stays logged in for 30 days on the mobile app.'],
        ['F-03', 'Reset password', 'A patient who forgot the password receives a reset link by email, valid for one hour.'],
        ['F-04', 'Family members', 'A patient can add up to five family members (children, parents) and book for them.'],
        ['SCR-01', 'Login screen', 'Email, password, a link to reset the password and a link to sign up.'],
      ],
    },
    {
      heading: '3. Appointments',
      reqs: [
        ['F-10', 'Search a doctor', 'A patient searches doctors by specialty, practice and name, and sees the next available slot of each doctor.'],
        ['F-11', 'Book a slot', 'A patient picks a free 20-minute slot, a reason for the visit and the person the appointment is for, then confirms.'],
        ['RG-11.1', 'No double booking', 'A slot can be booked by only one patient. If two patients confirm the same slot, the second one is told it is no longer free.'],
        ['RG-11.2', 'Booking window', 'Slots can be booked from 2 hours to 60 days in advance.'],
        ['F-12', 'Cancel or move an appointment', 'A patient cancels or moves an appointment until 24 hours before it starts. Later, the practice must be called.'],
        ['F-13', 'My appointments', 'A patient sees upcoming and past appointments, with the doctor, the practice address and a map link.'],
        ['SCR-10', 'Doctor profile', 'Photo, specialty, languages spoken, practice address, fees and the calendar of free slots for the next 14 days.'],
        ['SCR-11', 'Booking confirmation', 'Summary of the appointment with buttons to add it to the phone calendar and to cancel.'],
      ],
    },
    {
      heading: '4. Payments',
      reqs: [
        ['F-20', 'Deposit for new patients', 'A first appointment with a doctor requires a 10 EUR deposit paid by card when booking. It is deducted from the consultation fee.'],
        ['RG-20.1', 'Deposit refund', 'The deposit is refunded automatically when the patient cancels more than 24 hours before the appointment, and kept otherwise.'],
        ['F-21', 'Receipts', 'A patient downloads a PDF receipt for every payment from the app.'],
      ],
    },
    {
      heading: '5. Notifications',
      reqs: [
        ['F-30', 'Appointment reminders', 'The patient receives a push notification and an SMS 24 hours before the appointment, and a push notification 2 hours before.'],
        ['F-31', 'Changes by the practice', 'When the practice moves or cancels an appointment, the patient is told at once by push and email.'],
      ],
    },
    {
      heading: '6. Back office',
      reqs: [
        ['F-40', 'Doctor calendars', 'Front desk staff open and close slots for each doctor, by week, with recurring weekly patterns.'],
        ['F-41', 'Book for a patient', 'Front desk staff book, move or cancel an appointment on behalf of a patient who calls.'],
        ['F-42', 'Daily list', 'Each practice prints the list of the day’s appointments per doctor.'],
        ['RG-42.1', 'Staff roles', 'Front desk staff see the appointments of their practice only. Managers see all practices.'],
      ],
    },
    {
      heading: '7. Quality requirements',
      reqs: [
        ['NFR-1', 'Response time', 'Search results and doctor calendars load in under 2 seconds on a 4G connection.'],
        ['NFR-2', 'Health data', 'Personal and health data are hosted in the EU by a certified health data host and encrypted at rest.'],
        ['NFR-3', 'Platforms', 'The mobile app supports iOS 16 and Android 11 and later. The website supports the last two versions of major browsers.'],
      ],
    },
    {
      heading: '8. Not in this release',
      reqs: [['OOS-1', 'Video consultations', 'Remote consultations by video are planned for a later release and are not part of this one.']],
    },
  ],
};

// Version 2: the client changed their mind on a few things.
const v2 = structuredClone(v1);
v2.subtitle = 'Functional specification, version 2.0';
const find = (code) => v2.sections.flatMap((s) => s.reqs ?? []).find((r) => r[0] === code);
find('RG-11.2')[2] = 'Slots can be booked from 1 hour to 90 days in advance.';
find('F-20')[2] = 'A first appointment with a doctor requires a 15 EUR deposit paid by card or Apple Pay when booking. It is deducted from the consultation fee.';
find('F-30')[2] = 'The patient receives a push notification 24 hours and 2 hours before the appointment. SMS reminders are dropped.';
v2.sections.find((s) => s.heading.startsWith('3.')).reqs.push(['F-14', 'Waiting list', 'When no slot is free in the next 7 days, a patient joins a waiting list and is notified when a slot opens.']);
v2.sections.find((s) => s.heading.startsWith('6.')).reqs = v2.sections.find((s) => s.heading.startsWith('6.')).reqs.filter((r) => r[0] !== 'F-42');
v2.sections.find((s) => s.heading.startsWith('8.')).reqs = [];
v2.sections.splice(v2.sections.length - 1, 0, {
  heading: '8. Video consultations',
  reqs: [
    ['F-50', 'Video consultation', 'A patient joins a video consultation from the app at the time of the appointment. The doctor starts it from the back office.'],
    ['RG-50.1', 'Video payment', 'Video consultations are paid in full by card when booking.'],
  ],
});
v2.sections[v2.sections.length - 1].heading = '9. Not in this release';

async function write(spec, file) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(spec.title);
  pdf.setAuthor('Atlas Clinic (fictional)');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595;
  const H = 842;
  const M = 64;
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const newPage = () => {
    page = pdf.addPage([W, H]);
    y = H - M;
  };
  const wrap = (text, f, size, width) => {
    const words = text.split(' ');
    const lines = [];
    let line = '';
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (f.widthOfTextAtSize(next, size) > width) {
        lines.push(line);
        line = w;
      } else line = next;
    }
    if (line) lines.push(line);
    return lines;
  };
  const text = (t, { f = font, size = 10.5, gap = 4, indent = 0, color = rgb(0.1, 0.1, 0.12) } = {}) => {
    for (const line of wrap(t, f, size, W - 2 * M - indent)) {
      if (y < M + 20) newPage();
      page.drawText(line, { x: M + indent, y, size, font: f, color });
      y -= size + gap;
    }
  };

  // Cover page.
  y = H / 2 + 60;
  text(spec.title, { f: bold, size: 22, gap: 10 });
  text(spec.subtitle, { size: 13, gap: 8, color: rgb(0.35, 0.35, 0.4) });
  text('Fictional document, for demonstration only.', { size: 10, color: rgb(0.5, 0.5, 0.55) });
  newPage();

  for (const [n, section] of spec.sections.entries()) {
    // Two sections per page, so the requirements spread over several pages.
    if (n > 0 && n % 2 === 0) newPage();
    y -= 6;
    text(section.heading, { f: bold, size: 14, gap: 10 });
    for (const p of section.paragraphs ?? []) {
      text(p);
      y -= 6;
    }
    for (const [code, title, body] of section.reqs ?? []) {
      text(`${code} ${title}: ${body}`);
      y -= 6;
    }
  }
  pdf.getPages().forEach((p, i) => {
    if (i > 0) p.drawText(`${i + 1}`, { x: W / 2, y: 32, size: 9, font, color: rgb(0.5, 0.5, 0.55) });
  });
  writeFileSync(file, await pdf.save());
  console.log(`✓ ${file} (${pdf.getPageCount()} pages)`);
}

mkdirSync('samples', { recursive: true });
await write(v1, 'samples/atlas-clinic-spec-v1.pdf');
await write(v2, 'samples/atlas-clinic-spec-v2.pdf');
