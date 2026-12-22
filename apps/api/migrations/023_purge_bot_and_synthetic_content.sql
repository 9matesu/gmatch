-- Purge bot/synthetic content that should never appear in the public feed or
-- profiles. Bots generate duel cards on the fly and never persist objects; any
-- legacy rows are placeholders or AI-slideshow artifacts.
-- Dependents first: deleting the parent rows first made these selects empty.
DELETE FROM CommentLikes
WHERE comment_id IN (
  SELECT id FROM Comments WHERE object_id IN (
    SELECT id FROM Objects WHERE owner_id LIKE 'bot_%' OR owner_id LIKE 'creator_%'
      OR id LIKE 'stream\_%' ESCAPE '\' OR id LIKE 'booru\_%' ESCAPE '\'
  )
);

DELETE FROM Comments
WHERE object_id IN (
  SELECT id FROM Objects WHERE owner_id LIKE 'bot_%' OR owner_id LIKE 'creator_%'
    OR id LIKE 'stream\_%' ESCAPE '\' OR id LIKE 'booru\_%' ESCAPE '\'
);

DELETE FROM PostLikes
WHERE object_id IN (
  SELECT id FROM Objects WHERE owner_id LIKE 'bot_%' OR owner_id LIKE 'creator_%'
    OR id LIKE 'stream\_%' ESCAPE '\' OR id LIKE 'booru\_%' ESCAPE '\'
);

DELETE FROM Saves
WHERE object_id IN (
  SELECT id FROM Objects WHERE owner_id LIKE 'bot_%' OR owner_id LIKE 'creator_%'
    OR id LIKE 'stream\_%' ESCAPE '\' OR id LIKE 'booru\_%' ESCAPE '\'
);

DELETE FROM LobbyLikes
WHERE image_id IN (SELECT id FROM LobbyImages WHERE owner_id LIKE 'bot_%' OR owner_id LIKE 'creator_%');

DELETE FROM LobbyComments
WHERE image_id IN (SELECT id FROM LobbyImages WHERE owner_id LIKE 'bot_%' OR owner_id LIKE 'creator_%');

DELETE FROM Objects
WHERE owner_id LIKE 'bot_%'
   OR owner_id LIKE 'creator_%'
   OR id LIKE 'stream\_%' ESCAPE '\'
   OR id LIKE 'booru\_%' ESCAPE '\';

DELETE FROM LobbyImages WHERE owner_id LIKE 'bot_%' OR owner_id LIKE 'creator_%';