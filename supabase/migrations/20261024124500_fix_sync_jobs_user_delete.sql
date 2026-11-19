ALTER TABLE public.sync_jobs
  DROP CONSTRAINT IF EXISTS sync_jobs_started_by_fkey;

ALTER TABLE public.sync_jobs
  ADD CONSTRAINT sync_jobs_started_by_fkey
  FOREIGN KEY (started_by)
  REFERENCES auth.users(id)
  ON DELETE SET NULL;
