# Panjul

Remote care monitoring. A **Care Receiver** shares a **Camera** from their laptop; paired **Caregivers** watch it live, are notified when a fall is detected, and acknowledge the resulting **Incident**.

## Language

**Care Receiver**:
The person being watched. Owns the camera laptop and decides when their **Camera** is shared.
_Avoid_: User, patient, monitored person, ward, elderly

**Caregiver**:
A person authorized to watch a **Care Receiver**'s **Camera** and acknowledge **Incidents**.
_Avoid_: Caretaker, watcher, operator, staff, family member

**Camera**:
A video source belonging to one **Care Receiver**. A **Care Receiver** may own several **Cameras** — a laptop webcam now, CCTV later.
_Avoid_: Feed, stream, device, CCTV

**Incident**:
A detected fall on one **Camera**, recorded with when it started and its acknowledgement state.
_Avoid_: Alert, event, fall report, notification

**Acknowledged**:
The **Incident** state set when a **Caregiver** confirms they have seen it; records who acknowledged and when.
_Avoid_: Cleared, dismissed, resolved, handled

**Escalation**:
Notifying a **Care Receiver**'s **Caregivers** again while an **Incident** stays unacknowledged.
_Avoid_: Reminder, repeat alert, retry
