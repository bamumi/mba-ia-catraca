# Gate F06
- F06-A1/R02/R07/R13 X07/X08: validate signup/login/logout, vitrine sold-out, browser direct URL no foreign event info; role controls enforced server-side.
- F06-A2 X09/X10: GET events → 200 list {id,name,startsAt,priceCents,availableSeats}; POST event purchase with buyerEmail,cardNumber → 202 {ticketId,code,status}; GET ticket → 200 {ticketId,code,eventId,status,checkedIn}; validate documented errors in exact order and no authenticated cross-action via cookie substitute.
- F06-A3/R04/R06/R10–R12 X09/X10: exercise official flow E1–E5 through browser and partner HTTP: both channels write same store; 30-way concurrency ×2, price changes preserve revenue, cancel+late gateway remains terminal. Verify bootstrap/gates/stop/restart from fresh clone.
