-- Remove engagement rows left behind by older purges/deletes whose parent
-- object or lobby image is gone. Safe to run on any database.
DELETE FROM CommentLikes WHERE comment_id NOT IN (SELECT id FROM Comments);

DELETE FROM Comments WHERE object_id NOT IN (SELECT id FROM Objects);

DELETE FROM PostLikes WHERE object_id NOT IN (SELECT id FROM Objects);

DELETE FROM Saves WHERE object_id NOT IN (SELECT id FROM Objects);

DELETE FROM StoryViews WHERE object_id NOT IN (SELECT id FROM Objects);

DELETE FROM LobbyComments WHERE image_id NOT IN (SELECT id FROM LobbyImages);

DELETE FROM LobbyLikes WHERE image_id NOT IN (SELECT id FROM LobbyImages);
