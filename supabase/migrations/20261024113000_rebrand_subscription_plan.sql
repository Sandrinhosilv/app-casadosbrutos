DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'subscriptions'
      AND column_name = 'plan_name'
  ) THEN
    EXECUTE
      'ALTER TABLE public.subscriptions ALTER COLUMN plan_name SET DEFAULT ''Casa dos Brutos Pro''';

    EXECUTE
      'UPDATE public.subscriptions
       SET plan_name = CASE
         WHEN plan_name = ''Manual Stock Pro'' THEN ''Casa dos Brutos Pro''
         ELSE ''Casa dos Brutos''
       END
       WHERE plan_name IN (''Manual Stock Pro'', ''Manual Stock'')';
  END IF;
END;
$$;
