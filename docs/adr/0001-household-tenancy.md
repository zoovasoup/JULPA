# Household tenancy, no facility layer

The priority table marks multi-facility management as future development, while every v1 must-have — fall detection, camera integration, caregiver notification, incident dashboard, acknowledgement — operates at household scale. Tenancy is therefore modelled as one **Care Receiver** with a roster of **Caregivers**; no Facility or Organization entity exists, and **Caregivers** link to **Care Receivers** directly.

## Considered Options

- **Facility-first** (staff accounts, many receivers per site, per-facility dashboards): rejected because it introduces an organization layer, role matrix, and dashboards that no must-have needs.

## Consequences

A **Caregiver** watching several **Care Receivers** has one direct link per receiver. A future facility layer groups receivers above the household but must not become the owner of **Cameras** or **Incidents**.
