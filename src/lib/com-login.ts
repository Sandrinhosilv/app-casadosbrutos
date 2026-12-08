// Chama uma função do servidor que exige login; se o token guardado tiver vencido
// (app aberto depois de horas), renova o login e tenta de novo uma vez.
import { supabase } from "@/integrations/supabase/client";

export async function comLogin<T>(chamar: () => Promise<T>): Promise<T> {
  try {
    return await chamar();
  } catch (e) {
    if (!/unauthorized/i.test(String((e as Error)?.message ?? e))) throw e;
    const { error } = await supabase.auth.refreshSession();
    if (error) throw e;
    return chamar();
  }
}
