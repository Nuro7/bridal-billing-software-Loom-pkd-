CREATE TABLE document_sequences (
  sequence_key TEXT PRIMARY KEY,
  last_value BIGINT NOT NULL CHECK(last_value>0)
);
