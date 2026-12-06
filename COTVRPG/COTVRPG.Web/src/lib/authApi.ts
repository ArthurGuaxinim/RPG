// Camada de autenticação sobre o Supabase Auth + tabelas profiles/user_preferences.
// Substitui os antigos endpoints /api/auth/* e /api/profile do backend .NET.
import { supabase } from './supabase'

export type Profile = {
  id: string
  username: string
  displayName: string
  email: string
  avatarUrl?: string
  createdAt: string
  preferences: { theme: 'dark' | 'light'; language: 'pt-BR' | 'en-US'; notificationsEnabled: boolean }
}

function friendly(error: { message?: string } | null, fallback: string): Error {
  return new Error(error?.message || fallback)
}

// Carrega o perfil do usuário logado (profiles + user_preferences). null se deslogado.
export async function loadProfile(): Promise<Profile | null> {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const { data: prof, error: profError } = await supabase
    .from('profiles')
    .select('id, username, display_name, avatar_url, created_at')
    .eq('id', user.id)
    .single()
  if (profError) throw friendly(profError, 'Não foi possível carregar o perfil.')

  const { data: prefs } = await supabase
    .from('user_preferences')
    .select('theme, language, notifications_enabled')
    .eq('user_id', user.id)
    .maybeSingle()

  return {
    id: prof.id,
    username: prof.username,
    displayName: prof.display_name,
    email: user.email ?? '',
    avatarUrl: prof.avatar_url ?? undefined,
    createdAt: prof.created_at,
    preferences: {
      theme: (prefs?.theme as 'dark' | 'light') ?? 'dark',
      language: (prefs?.language as 'pt-BR' | 'en-US') ?? 'pt-BR',
      notificationsEnabled: prefs?.notifications_enabled ?? true,
    },
  }
}

// Login por e-mail (Fase 1 — login por nome de usuário fica para depois).
export async function signIn(identifier: string, password: string): Promise<void> {
  const email = identifier.trim()
  if (!email.includes('@')) {
    throw new Error('Por enquanto, entre com o seu e-mail (login por nome de usuário virá depois).')
  }
  const { error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) throw friendly(error, 'E-mail ou senha inválidos.')
}

export type RegisterInput = {
  username: string
  displayName: string
  email: string
  password: string
  confirmPassword: string
}

// Cadastro. O trigger handle_new_user cria profile + user_preferences.
// Retorna needsConfirmation=true quando a confirmação de e-mail está ligada.
export async function register(input: RegisterInput): Promise<{ needsConfirmation: boolean }> {
  if (input.password !== input.confirmPassword) {
    throw new Error('As senhas não coincidem.')
  }
  const { data, error } = await supabase.auth.signUp({
    email: input.email.trim(),
    password: input.password,
    options: { data: { username: input.username.trim(), display_name: input.displayName.trim() } },
  })
  if (error) throw friendly(error, 'Não foi possível criar a conta.')
  return { needsConfirmation: !data.session }
}

export async function signOut(): Promise<void> {
  const { error } = await supabase.auth.signOut()
  if (error) throw friendly(error, 'Erro ao sair.')
}

export async function requestPasswordReset(email: string): Promise<void> {
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: window.location.origin + window.location.pathname,
  })
  if (error) throw friendly(error, 'Não foi possível solicitar a recuperação.')
}

// Aplica a nova senha após o usuário abrir o link de recuperação (sessão de recovery ativa).
export async function applyNewPassword(password: string, confirmPassword: string): Promise<void> {
  if (password !== confirmPassword) throw new Error('As senhas não coincidem.')
  const { error } = await supabase.auth.updateUser({ password })
  if (error) throw friendly(error, 'Não foi possível redefinir a senha.')
}

// Troca de senha com verificação da senha atual (reautentica antes).
export async function changePassword(
  email: string,
  currentPassword: string,
  newPassword: string,
  confirmNewPassword: string,
): Promise<void> {
  if (newPassword !== confirmNewPassword) throw new Error('As senhas não coincidem.')
  const { error: signInError } = await supabase.auth.signInWithPassword({ email, password: currentPassword })
  if (signInError) throw new Error('Senha atual incorreta.')
  const { error } = await supabase.auth.updateUser({ password: newPassword })
  if (error) throw friendly(error, 'Não foi possível alterar a senha.')
}

export type SaveProfileInput = {
  displayName: string
  avatarUrl: string | null
  theme: string
  language: string
  notificationsEnabled: boolean
}

export async function saveProfile(input: SaveProfileInput): Promise<Profile> {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Sessão expirada.')

  const { error: profError } = await supabase
    .from('profiles')
    .update({ display_name: input.displayName, avatar_url: input.avatarUrl })
    .eq('id', user.id)
  if (profError) throw friendly(profError, 'Erro ao salvar o perfil.')

  const { error: prefError } = await supabase
    .from('user_preferences')
    .update({ theme: input.theme, language: input.language, notifications_enabled: input.notificationsEnabled })
    .eq('user_id', user.id)
  if (prefError) throw friendly(prefError, 'Erro ao salvar as preferências.')

  const profile = await loadProfile()
  if (!profile) throw new Error('Sessão expirada.')
  return profile
}
