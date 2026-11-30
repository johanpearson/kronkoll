-- Preliminära transaktioner (PDNG) hämtas inte längre (adapter-enablebanking hoppar över dem), och appen visar bara bokförda.
-- Raderna som redan sparats tas bort, tillsammans med de som markerats som borttagna när banken slutade skicka dem.
-- Uppdelningar och andra rader som hör till dem följer med via ON DELETE CASCADE. Kolumnen och statusvärdena finns kvar.
DELETE FROM `transactions` WHERE `status` IN ('pending', 'removed');
